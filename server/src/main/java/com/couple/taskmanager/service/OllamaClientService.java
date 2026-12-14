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
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestTemplate;

import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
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
    private final RestTemplate healthRestTemplate;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    public OllamaClientService() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(15_000);
        factory.setReadTimeout(300_000); // 5 minutes safe for GPU inference
        this.restTemplate = new RestTemplate(factory);

        SimpleClientHttpRequestFactory healthFactory = new SimpleClientHttpRequestFactory();
        healthFactory.setConnectTimeout(4_000);
        healthFactory.setReadTimeout(4_000);
        this.healthRestTemplate = new RestTemplate(healthFactory);
    }

    /**
     * Checks reachability of the configured local Ollama instance (/api/tags).
     */
    @SuppressWarnings("unchecked")
    public OllamaHealthStatus checkHealth() {
        if (ollamaApiUrl == null || ollamaApiUrl.isBlank()) {
            return new OllamaHealthStatus(false, "", visionModel, "URL Ollama non configurée.");
        }
        String tagsUrl = deriveTagsUrl(ollamaApiUrl);
        try {
            ResponseEntity<String> res = healthRestTemplate.getForEntity(tagsUrl, String.class);
            boolean modelFound = false;
            if (res.getBody() != null) {
                Map<String, Object> root = objectMapper.readValue(res.getBody(), Map.class);
                Object modelsObj = root.get("models");
                if (modelsObj instanceof List<?> models) {
                    for (Object item : models) {
                        if (item instanceof Map<?, ?> m) {
                            Object name = m.get("name");
                            if (name != null && name.toString().startsWith(visionModel.split(":")[0])) {
                                modelFound = true;
                                break;
                            }
                        }
                    }
                }
            }
            String message = modelFound
                    ? "IA locale prête (" + visionModel + ")"
                    : "Ollama joignable, mais modèle " + visionModel + " non détecté";
            return new OllamaHealthStatus(true, ollamaApiUrl, visionModel, message);
        } catch (Exception e) {
            return new OllamaHealthStatus(
                    false,
                    ollamaApiUrl,
                    visionModel,
                    "IA locale injoignable (" + ollamaApiUrl + ") : " + simplifyConnectionError(e)
            );
        }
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
            options.put("num_ctx", 6144);
            options.put("num_predict", 3072);
            options.put("repeat_penalty", 1.15);
            options.put("repeat_last_n", 64);

            String selectedModel = isVision ? visionModel : textModel;

            Map<String, Object> requestBody = new HashMap<>();
            requestBody.put("model", selectedModel);
            requestBody.put("messages", List.of(message));
            requestBody.put("stream", false);
            requestBody.put("keep_alive", "15m");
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
                throw new OllamaException("OLLAMA_EMPTY", "L'IA locale n'a retourné aucun contenu.");
            }

            String rawText = (String) responseMessage.get("content");
            return extractCleanJson(rawText);
        } catch (OllamaException e) {
            throw e;
        } catch (RestClientResponseException e) {
            System.err.println("Ollama HTTP Error (" + e.getStatusCode() + "): " + e.getResponseBodyAsString());
            throw new OllamaException("OLLAMA_HTTP_" + e.getStatusCode().value(),
                    "Erreur Ollama (" + e.getStatusCode().value() + ") : vérifiez le modèle " + visionModel + ".");
        } catch (ResourceAccessException e) {
            Throwable rootCause = unwrapCause(e);
            if (rootCause instanceof SocketTimeoutException && !isConnectTimeout(rootCause)) {
                System.err.println("Ollama Read Timeout: " + e.getMessage());
                throw new OllamaException("OLLAMA_TIMEOUT",
                        "L'IA locale a pris trop de temps à analyser l'image (timeout 5 min). Essayez une photo plus nette ou recadrée.");
            }
            System.err.println("Ollama Connection Error (" + ollamaApiUrl + "): " + e.getMessage());
            throw new OllamaException("OLLAMA_UNREACHABLE",
                    "Impossible de joindre votre serveur Ollama (" + ollamaApiUrl + "). Vérifiez que votre PC / Ollama est allumé et accessible.");
        } catch (Exception e) {
            System.err.println("Ollama API Error: " + e.getMessage());
            throw new OllamaException("OLLAMA_ERROR", "Erreur IA locale : " + simplifyConnectionError(e));
        }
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
