package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.HttpMethod;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.NoOpResponseErrorHandler;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class OllamaClientService {

    private static final int MAX_RESPONSE_BYTES = 512 * 1024;
    private static final int MAX_MODEL_OUTPUT_CHARS = 128_000;

    @Value("${ollama.api.url}")
    private String ollamaApiUrl;

    @Value("${ollama.fallback.api.url:}")
    private String fallbackOllamaApiUrl;

    @Value("${ollama.model.text:qwen3.5:4b}")
    private String textModel;

    @Value("${ollama.model.vision:qwen3.5:4b}")
    private String visionModel;

    @Value("${ollama.fallback.model.text:qwen3.5:4b}")
    private String fallbackTextModel;

    @Value("${ollama.fallback.model.vision:qwen3.5:4b}")
    private String fallbackVisionModel;

    private final RestTemplate primaryFailFastRestTemplate;
    private final RestTemplate standardRestTemplate;
    private final RestTemplate healthRestTemplate;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    public OllamaClientService() {
        this.primaryFailFastRestTemplate = createClient(3_500, 300_000);
        this.standardRestTemplate = createClient(15_000, 300_000);
        this.healthRestTemplate = createClient(2_500, 3_000);
    }

    private RestTemplate createClient(int connectTimeout, int readTimeout) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory() {
            @Override
            protected void prepareConnection(HttpURLConnection connection, String method) throws IOException {
                super.prepareConnection(connection, method);
                connection.setInstanceFollowRedirects(false);
            }
        };
        factory.setConnectTimeout(connectTimeout);
        factory.setReadTimeout(readTimeout);
        RestTemplate client = new RestTemplate(factory);
        client.setErrorHandler(new NoOpResponseErrorHandler());
        return client;
    }

    private String readResponse(ClientHttpResponse response) throws IOException {
        int status = response.getStatusCode().value();
        if (!response.getStatusCode().is2xxSuccessful()) {
            throw new OllamaException("OLLAMA_HTTP_" + status, "Erreur HTTP Ollama (" + status + ").");
        }
        byte[] bytes = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
        if (bytes.length > MAX_RESPONSE_BYTES) {
            throw new OllamaException("OLLAMA_RESPONSE_SIZE", "La réponse de l’IA locale est trop volumineuse.");
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    /**
     * Checks reachability of the primary (and optional fallback) Ollama instance (/api/tags).
     */
    public OllamaHealthStatus checkHealth() {
        boolean hasFallback = hasDistinctFallback();
        OllamaHealthStatus primaryStatus = checkSingleEndpointHealth(ollamaApiUrl, visionModel, true, hasFallback);
        if (primaryStatus.reachable()) {
            return primaryStatus;
        }

        if (hasFallback) {
            OllamaHealthStatus fallbackStatus = checkSingleEndpointHealth(fallbackOllamaApiUrl, fallbackVisionModel, false, false);
            if (fallbackStatus.reachable()) {
                return new OllamaHealthStatus(
                        true,
                        fallbackOllamaApiUrl,
                        fallbackVisionModel,
                        "IA Principale hors ligne · Secours prête (" + fallbackVisionModel + ")"
                );
            }
            return new OllamaHealthStatus(
                    false,
                    ollamaApiUrl,
                    visionModel,
                    primaryStatus.message() + " | Secours également injoignable (" + fallbackOllamaApiUrl + ")"
            );
        }

        return primaryStatus;
    }

    @SuppressWarnings("unchecked")
    private OllamaHealthStatus checkSingleEndpointHealth(String url, String model, boolean isPrimary, boolean hasFallback) {
        if (url == null || url.isBlank()) {
            return new OllamaHealthStatus(false, "", model, "URL Ollama non configurée.");
        }
        String tagsUrl = deriveTagsUrl(url);
        try {
            String response = healthRestTemplate.execute(tagsUrl, HttpMethod.GET, null, this::readResponse);
            boolean modelFound = false;
            if (response != null) {
                Map<String, Object> root = objectMapper.readValue(response, Map.class);
                Object modelsObj = root.get("models");
                if (modelsObj instanceof List<?> models) {
                    String prefix = model != null ? model.split(":")[0] : "";
                    for (Object item : models) {
                        if (item instanceof Map<?, ?> m) {
                            Object name = m.get("name");
                            if (name != null && !prefix.isEmpty() && name.toString().startsWith(prefix)) {
                                modelFound = true;
                                break;
                            }
                        }
                    }
                }
            }
            String role = hasFallback ? (isPrimary ? "IA Principale" : "IA Secours") : "IA locale";
            String message = modelFound
                    ? role + " prête (" + model + ")"
                    : role + " joignable, modèle " + model + " non détecté";
            return new OllamaHealthStatus(true, url, model, message);
        } catch (Exception e) {
            String role = hasFallback ? (isPrimary ? "IA Principale" : "IA Secours") : "IA locale";
            return new OllamaHealthStatus(
                    false,
                    url,
                    model,
                    role + " injoignable (" + url + ") : " + simplifyConnectionError(e)
            );
        }
    }

    /**
     * Sends a prompt (and optional base64 image) to the primary Ollama instance,
     * automatically falling back to the secondary instance if configured and primary fails.
     */
    public String chatJson(String prompt, String base64Image, double temperature) {
        boolean isVision = base64Image != null && !base64Image.isBlank();
        String primaryModel = isVision ? visionModel : textModel;
        boolean hasFallback = hasDistinctFallback();

        try {
            RestTemplate clientToUse = hasFallback ? primaryFailFastRestTemplate : standardRestTemplate;
            return executeChatJson(ollamaApiUrl, primaryModel, prompt, base64Image, temperature, clientToUse);
        } catch (OllamaException primaryEx) {
            if (!hasFallback) {
                throw primaryEx;
            }
            System.err.println("Primary Ollama (" + ollamaApiUrl + ") failed [" + primaryEx.getCode() + ": "
                    + primaryEx.getMessage() + "]. Falling back to secondary (" + fallbackOllamaApiUrl + ")...");

            String secondaryModel = isVision
                    ? (isBlank(fallbackVisionModel) ? primaryModel : fallbackVisionModel)
                    : (isBlank(fallbackTextModel) ? primaryModel : fallbackTextModel);

            try {
                return executeChatJson(fallbackOllamaApiUrl, secondaryModel, prompt, base64Image, temperature, standardRestTemplate);
            } catch (OllamaException secondaryEx) {
                throw new OllamaException(
                        secondaryEx.getCode(),
                        "Échec IA Principale (" + primaryEx.getMessage() + ") et IA Secours (" + secondaryEx.getMessage() + ")."
                );
            }
        }
    }

    protected String executeChatJson(
            String targetUrl,
            String selectedModel,
            String prompt,
            String base64Image,
            double temperature,
            RestTemplate client
    ) {
        if (isBlank(targetUrl)) {
            throw new OllamaException("OLLAMA_UNCONFIGURED", "URL Ollama non configurée.");
        }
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
            options.put("num_ctx", isVision ? 8192 : 6144);
            options.put("num_predict", 4096);
            // Keep repeat_penalty=1.0 for Qwen models so repeated JSON keys/prices are never dropped
            options.put("repeat_penalty", 1.0);

            Map<String, Object> requestBody = new HashMap<>();
            requestBody.put("model", selectedModel);
            requestBody.put("messages", List.of(message));
            requestBody.put("stream", false);
            requestBody.put("keep_alive", "15m");
            requestBody.put("format", "json");
            if (selectedModel != null && selectedModel.contains("qwen3")) {
                requestBody.put("think", false);
            }
            requestBody.put("options", options);

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            var entity = new HttpEntity<>(requestBody, headers);

            String response = client.execute(targetUrl, HttpMethod.POST, client.httpEntityCallback(entity), this::readResponse);
            return extractMessageJsonFromRawResponse(response);
        } catch (OllamaException e) {
            throw e;
        } catch (ResourceAccessException e) {
            Throwable rootCause = unwrapCause(e);
            if (rootCause instanceof SocketTimeoutException && !isConnectTimeout(rootCause)) {
                System.err.println("Ollama Read Timeout (" + targetUrl + "): " + e.getMessage());
                throw new OllamaException("OLLAMA_TIMEOUT",
                        "L'IA locale (" + targetUrl + ") a pris trop de temps à analyser l'image (timeout 5 min).");
            }
            System.err.println("Ollama Connection Error (" + targetUrl + "): " + e.getMessage());
            throw new OllamaException("OLLAMA_UNREACHABLE",
                    "Impossible de joindre Ollama (" + targetUrl + ").");
        } catch (Exception e) {
            throw new OllamaException("OLLAMA_ERROR", "La réponse de l’IA locale est invalide.");
        }
    }

    protected String extractMessageJsonFromRawResponse(String rawBody) throws Exception {
        if (rawBody == null || rawBody.length() > MAX_RESPONSE_BYTES) {
            throw new OllamaException("OLLAMA_RESPONSE_SIZE", "Réponse de l’IA locale absente ou trop volumineuse.");
        }
        var content = objectMapper.readTree(rawBody).path("message").path("content");
        if (!content.isTextual() || content.asText().isBlank()) {
            throw new OllamaException("OLLAMA_EMPTY", "L'IA locale n'a retourné aucun contenu.");
        }
        String rawText = content.asText();
        if (rawText.length() > MAX_MODEL_OUTPUT_CHARS) {
            throw new OllamaException("OLLAMA_RESPONSE_SIZE", "La réponse de l’IA locale est trop volumineuse.");
        }
        return extractCleanJson(rawText);
    }

    private boolean hasDistinctFallback() {
        return !isBlank(fallbackOllamaApiUrl)
                && !fallbackOllamaApiUrl.trim().equalsIgnoreCase(ollamaApiUrl != null ? ollamaApiUrl.trim() : "");
    }

    private boolean isBlank(String s) {
        return s == null || s.trim().isEmpty();
    }

    private String deriveTagsUrl(String chatUrl) {
        try {
            URI uri = URI.create(chatUrl.trim());
            int port = uri.getPort();
            return uri.getScheme() + "://" + uri.getHost() + (port != -1 ? ":" + port : "") + "/api/tags";
        } catch (Exception e) {
            return chatUrl.replace("/api/chat", "/api/tags");
        }
    }

    private Throwable unwrapCause(Throwable t) {
        Throwable cur = t;
        while (cur.getCause() != null && cur.getCause() != cur) {
            cur = cur.getCause();
        }
        return cur;
    }

    private boolean isConnectTimeout(Throwable t) {
        String msg = t.getMessage() != null ? t.getMessage().toLowerCase() : "";
        return t instanceof ConnectException || t instanceof UnknownHostException || msg.contains("connect");
    }

    private String simplifyConnectionError(Throwable e) {
        Throwable root = unwrapCause(e);
        if (root instanceof UnknownHostException) {
            return "Hôte introuvable (" + root.getMessage() + ")";
        }
        if (root instanceof ConnectException) {
            return "Connexion refusée";
        }
        if (root instanceof SocketTimeoutException) {
            return "Délai de connexion dépassé";
        }
        return root.getMessage() != null ? root.getMessage() : "Erreur inconnue";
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

    public record OllamaHealthStatus(boolean reachable, String apiUrl, String model, String message) {}

    public static class OllamaException extends RuntimeException {
        private final String code;

        public OllamaException(String code, String message) {
            super(message);
            this.code = code;
        }

        public String getCode() {
            return code;
        }
    }
}
