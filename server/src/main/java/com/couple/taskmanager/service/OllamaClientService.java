package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class OllamaClientService {

    @Value("${ollama.api.url}")
    private String ollamaApiUrl;

    @Value("${ollama.model.text:qwen3.5:4b}")
    private String textModel;

    @Value("${ollama.model.vision:qwen3.5:4b}")
    private String visionModel;

    private final RestTemplate restTemplate;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    public OllamaClientService() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(10_000);  // 10 seconds
        factory.setReadTimeout(300_000);    // 3 minutes (safe for bulk recipes / vision on GTX 1060)
        this.restTemplate = new RestTemplate(factory);
    }

    /**
     * Sends a prompt (and optional base64 image) to Ollama and returns the cleaned JSON string.
     */
    @SuppressWarnings("unchecked")
    public String chatJson(String prompt, String base64Image, double temperature) {
        try {
            Map<String, Object> message = new HashMap<>();
            message.put("role", "user");
            message.put("content", prompt);

            boolean isVision = base64Image != null && !base64Image.isBlank();
            if (isVision) {
                message.put("images", List.of(base64Image));
            }

            Map<String, Object> options = new HashMap<>();
            options.put("temperature", temperature);
            options.put("num_ctx", 4096);
            options.put("num_predict", 1024);
            options.put("repeat_penalty", 1.15);
            options.put("repeat_last_n", 64);

            String selectedModel = isVision ? visionModel : textModel;

            Map<String, Object> requestBody = new HashMap<>();
            requestBody.put("model", selectedModel);
            requestBody.put("messages", List.of(message));
            requestBody.put("stream", false);
            requestBody.put("format", "json");
            if (selectedModel.contains("qwen3")) {
                requestBody.put("think", false);
            }
            requestBody.put("options", options);

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            var entity = new HttpEntity<>(requestBody, headers);

            ResponseEntity<String> response = restTemplate.postForEntity(ollamaApiUrl, entity, String.class);
            String rawBody = response.getBody();

            Map<String, Object> root = objectMapper.readValue(rawBody, Map.class);
            Map<String, Object> responseMessage = (Map<String, Object>) root.get("message");
            if (responseMessage == null || !responseMessage.containsKey("content")) {
                throw new RuntimeException("Ollama returned no message content: " + rawBody);
            }

            String rawText = (String) responseMessage.get("content");
            return extractCleanJson(rawText);
        } catch (Exception e) {
            System.err.println("Ollama API Error: " + e.getMessage());
            throw new RuntimeException("Local AI Request Error: " + e.getMessage(), e);
        }
    }

    private String extractCleanJson(String rawText) {
        String cleanJson = rawText.replaceAll("(?i)```json", "").replace("```", "").trim();

        int firstBracket = cleanJson.indexOf("[");
        int lastBracket = cleanJson.lastIndexOf("]");
        int firstBrace = cleanJson.indexOf("{");
        int lastBrace = cleanJson.lastIndexOf("}");

        if (firstBracket != -1 && lastBracket != -1 && (firstBrace == -1 || firstBracket < firstBrace)) {
            return cleanJson.substring(firstBracket, lastBracket + 1);
        } else if (firstBrace != -1 && lastBrace != -1) {
            return cleanJson.substring(firstBrace, lastBrace + 1);
        }
        return cleanJson;
    }
}