package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestTemplate;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Runs deterministic PP-OCRv5 receipt line extraction and Y-coordinate row clustering
 * either via an optional external OCR HTTP endpoint or via the bundled local Python worker.
 */
@Service
public class ReceiptOcrService {

    @Value("${receipt.ocr.enabled:true}")
    private boolean ocrEnabled = true;

    @Value("${receipt.ocr.url:}")
    private String ocrServiceUrl = "";

    @Value("${receipt.ocr.python-bin:}")
    private String pythonBin = "";

    @Value("${receipt.ocr.script-path:}")
    private String scriptPath = "";

    private final RestTemplate httpClient;
    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);

    public ReceiptOcrService() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2_500);
        factory.setReadTimeout(60_000);
        this.httpClient = new RestTemplate(factory);
    }

    public boolean isEnabled() {
        return ocrEnabled;
    }

    public OcrExtractionResult extractStructuredLines(byte[] imageBytes) {
        if (!ocrEnabled || imageBytes == null || imageBytes.length == 0) {
            return null;
        }

        if (ocrServiceUrl != null && !ocrServiceUrl.isBlank()) {
            try {
                OcrExtractionResult remote = callHttpOcr(imageBytes);
                if (remote != null && remote.hasUsableText()) {
                    return remote;
                }
            } catch (Exception e) {
                System.err.println("External OCR endpoint (" + ocrServiceUrl + ") unavailable, trying local worker: " + e.getMessage());
            }
        }

        return runLocalPythonOcr(imageBytes);
    }

    private OcrExtractionResult callHttpOcr(byte[] imageBytes) throws Exception {
        String endpoint = ocrServiceUrl.trim();
        if (!endpoint.endsWith("/ocr")) {
            endpoint = endpoint.endsWith("/") ? endpoint + "ocr" : endpoint + "/ocr";
        }

        ByteArrayResource resource = new ByteArrayResource(imageBytes) {
            @Override
            public String getFilename() {
                return "receipt.jpg";
            }
        };

        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", resource);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);

        ResponseEntity<String> response = httpClient.postForEntity(endpoint, new HttpEntity<>(body, headers), String.class);
        return parseOcrJson(response.getBody());
    }

    private OcrExtractionResult runLocalPythonOcr(byte[] imageBytes) {
        String resolvedScript = resolveScriptPath();
        String resolvedPython = resolvePythonBin();
        if (resolvedScript == null || resolvedPython == null) {
            return null;
        }

        Path tempImage = null;
        try {
            tempImage = Files.createTempFile("ctm-receipt-", ".jpg");
            Files.write(tempImage, imageBytes);

            ProcessBuilder pb = new ProcessBuilder(
                    resolvedPython,
                    resolvedScript,
                    "--image",
                    tempImage.toAbsolutePath().toString()
            );
            pb.redirectErrorStream(false);

            Process process = pb.start();
            byte[] stdoutBytes = process.getInputStream().readAllBytes();
            byte[] stderrBytes = process.getErrorStream().readAllBytes();

            boolean finished = process.waitFor(60, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                System.err.println("Local RapidOCR worker timed out after 60s.");
                return null;
            }

            String stdout = new String(stdoutBytes, StandardCharsets.UTF_8).trim();
            if (process.exitValue() != 0 || stdout.isEmpty()) {
                String stderr = new String(stderrBytes, StandardCharsets.UTF_8).trim();
                System.err.println("Local RapidOCR worker exited with code " + process.exitValue() + ": " + stderr);
                return null;
            }

            return parseOcrJson(stdout);
        } catch (Exception e) {
            System.err.println("Local RapidOCR invocation failed: " + e.getMessage());
            return null;
        } finally {
            if (tempImage != null) {
                try {
                    Files.deleteIfExists(tempImage);
                } catch (Exception ignored) {
                }
            }
        }
    }

    protected OcrExtractionResult parseOcrJson(String json) throws Exception {
        if (json == null || json.isBlank()) {
            return null;
        }
        // Keep only the last JSON object line in case any library emitted log noise
        int lastBrace = json.lastIndexOf('{');
        int firstBrace = json.indexOf('{');
        String payload = (firstBrace >= 0 && lastBrace >= firstBrace) ? json.substring(firstBrace) : json;

        JsonNode root = objectMapper.readTree(payload);
        if (!root.path("success").asBoolean(false)) {
            return null;
        }
        String text = root.path("reconstructedText").asText("").trim();
        int lineCount = root.path("lineCount").asInt(0);
        double avgConf = root.path("avgConfidence").asDouble(0.0);
        int elapsedMs = root.path("elapsedMs").asInt(0);
        return new OcrExtractionResult(text, lineCount, avgConf, elapsedMs);
    }

    private String resolveScriptPath() {
        List<String> candidates = List.of(
                scriptPath != null ? scriptPath.trim() : "",
                "/app/ocr/receipt_ocr.py",
                "ocr/receipt_ocr.py",
                "server/ocr/receipt_ocr.py"
        );
        for (String candidate : candidates) {
            if (!candidate.isEmpty() && new File(candidate).isFile()) {
                return candidate;
            }
        }
        return null;
    }

    private String resolvePythonBin() {
        List<String> candidates = List.of(
                pythonBin != null ? pythonBin.trim() : "",
                "/opt/ocr-venv/bin/python",
                "/usr/bin/python3",
                "python3"
        );
        for (String candidate : candidates) {
            if (candidate.isEmpty()) continue;
            if (!candidate.contains("/") && !candidate.contains("\\")) {
                return candidate;
            }
            if (new File(candidate).canExecute()) {
                return candidate;
            }
        }
        return null;
    }

    public record OcrExtractionResult(
            String reconstructedText,
            int lineCount,
            double avgConfidence,
            int elapsedMs
    ) {
        public boolean hasUsableText() {
            return reconstructedText != null && !reconstructedText.isBlank() && lineCount >= 2;
        }
    }
}
