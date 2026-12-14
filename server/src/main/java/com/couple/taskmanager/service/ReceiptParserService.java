package com.couple.taskmanager.service;

import com.couple.taskmanager.model.ReceiptItem;
import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.*;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Service
public class ReceiptParserService {

    private static final int MAX_IMAGE_DIMENSION = 1600;
    private static final long JOB_TTL_MS = 30 * 60 * 1000L;

    @Autowired
    private OllamaClientService ollamaClientService;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    private final ExecutorService executor = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "receipt-ai-worker");
        t.setDaemon(true);
        return t;
    });

    private final ConcurrentHashMap<String, ReceiptAnalysisJob> jobs = new ConcurrentHashMap<>();

    private static final String RECEIPT_JSON_SCHEMA = """
    {
      "storeName": "Store Name",
      "totalReceiptTaxes": 2.29,
      "items": [
        {
          "name": "Item Name",
          "price": 10.99,
          "taxable": false
        }
      ]
    }
    """;

    @PreDestroy
    public void shutdownExecutor() {
        executor.shutdownNow();
    }

    public OllamaClientService.OllamaHealthStatus getAiHealth() {
        return ollamaClientService.checkHealth();
    }

    public String startAsyncAnalysis(MultipartFile file, Long householdId) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Le fichier image du reçu est vide.");
        }
        cleanupExpiredJobs();

        byte[] rawBytes = file.getBytes();
        String jobId = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        ReceiptAnalysisJob job = new ReceiptAnalysisJob(jobId, householdId, now);
        jobs.put(jobId, job);

        executor.submit(() -> {
            try {
                job.setStage("Préparation de l'image...");
                byte[] optimizedBytes = optimizeImageBytes(rawBytes);

                job.setStage("Analyse par l'IA locale en cours...");
                ParsedReceiptDto result = parseReceiptBytes(optimizedBytes);
                job.complete(result);
            } catch (Exception e) {
                String msg = e.getMessage() != null && !e.getMessage().isBlank()
                        ? e.getMessage()
                        : "Erreur lors de l'analyse du reçu par l'IA locale.";
                job.fail(msg);
            }
        });

        return jobId;
    }

    public ReceiptAnalysisJobView getJobStatus(String jobId, Long householdId) {
        ReceiptAnalysisJob job = jobs.get(jobId);
        if (job == null) {
            throw new NoSuchElementException("Tâche d'analyse introuvable ou expirée.");
        }
        if (!Objects.equals(job.householdId, householdId)) {
            throw new AccessDeniedException("Accès refusé à cette tâche d'analyse.");
        }
        return job.toView();
    }

    public ParsedReceiptDto parseReceiptImage(MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Le fichier image du reçu est vide.");
        }
        byte[] optimizedBytes = optimizeImageBytes(file.getBytes());
        return parseReceiptBytes(optimizedBytes);
    }

    protected ParsedReceiptDto parseReceiptBytes(byte[] imageBytes) {
        String base64Image = Base64.getEncoder().encodeToString(imageBytes);

        String promptText = """
        Analyze this grocery receipt image line by line. Extract the name of the store and all purchased items with their exact prices.
        CRITICAL INSTRUCTIONS FOR ACCURACY:
        1. Identify the store name at the top of the receipt.
        2. Read strictly sequentially. DO NOT skip lines or mix up horizontal rows.
        3. Watch out for 'CONSIGNE' (bottle deposits) and 'RABAIS' (discounts). These are usually indented below a main item.
        4. Treat 'CONSIGNE' and 'RABAIS' as separate, individual items in the JSON array with their own prices (discounts should be negative numbers). DO NOT assign a Consigne or Rabais price to the item below it.
        5. Double-check that the price you extract perfectly aligns horizontally with the item name on that specific row.
        6. Determine if each item is taxable based on the receipt indicators (like FP, asterisks, or tax codes next to the price).
        7. Ignore subtotals, taxes, tips, and the final total at the very bottom.
        8. Include taxes to the json object in the appropriate totalReceiptTaxes box, to calculate it if it isnt hard written, take the final total minus the subtotal, that should give you the total taxes amount.
        """;

        String finalPrompt = promptText + "\n\nIMPORTANT: Return ONLY raw valid JSON matching this exact structure:\n" + RECEIPT_JSON_SCHEMA;
        String cleanJson = ollamaClientService.chatJson(finalPrompt, base64Image, 0.1);
        return parseJsonTolerantly(cleanJson);
    }

    protected ParsedReceiptDto parseJsonTolerantly(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            throw new RuntimeException("L'IA locale a retourné une réponse vide.");
        }
        try {
            return mapJsonTree(objectMapper.readTree(rawJson));
        } catch (Exception primaryErr) {
            // Recover truncated JSON if the LLM stopped before closing ] }
            String salvaged = attemptTruncatedReceiptRecovery(rawJson);
            if (salvaged != null) {
                try {
                    return mapJsonTree(objectMapper.readTree(salvaged));
                } catch (Exception ignored) {
                    // Fall through to structured error
                }
            }
            System.err.println("==== OLLAMA RECEIPT PARSING ERROR ====");
            System.err.println("Clean JSON: " + rawJson);
            primaryErr.printStackTrace();
            throw new RuntimeException("L'IA locale n'a pas pu structurer le reçu en JSON valide.");
        }
    }

    private ParsedReceiptDto mapJsonTree(JsonNode root) {
        if (root == null || root.isMissingNode()) {
            throw new RuntimeException("Réponse JSON invalide de l'IA locale.");
        }

        ParsedReceiptDto dto = new ParsedReceiptDto();
        String store = root.path("storeName").asText("").trim();
        dto.setStoreName(store.isEmpty() ? "Magasin" : store);
        dto.setTotalReceiptTaxes(parseFlexibleDouble(root.path("totalReceiptTaxes"), 0.0));

        List<ReceiptItem> items = new ArrayList<>();
        JsonNode itemsNode = root.path("items");
        if (itemsNode.isArray()) {
            for (JsonNode n : itemsNode) {
                String name = n.path("name").asText("").trim();
                if (name.isEmpty()) continue;
                ReceiptItem item = new ReceiptItem();
                item.setName(name);
                item.setPrice(parseFlexibleDouble(n.path("price"), 0.0));
                item.setTaxable(parseFlexibleBoolean(n.path("taxable")));
                items.add(item);
            }
        }

        if (items.isEmpty()) {
            throw new RuntimeException("Aucun article lisible détecté sur ce reçu. Essayez avec un meilleur éclairage.");
        }
        dto.setItems(items);
        return dto;
    }

    private String attemptTruncatedReceiptRecovery(String rawJson) {
        int itemsIdx = rawJson.indexOf("\"items\"");
        if (itemsIdx == -1) return null;
        int arrayStart = rawJson.indexOf("[", itemsIdx);
        if (arrayStart == -1) return null;
        int lastCompleteObj = rawJson.lastIndexOf("}");
        if (lastCompleteObj <= arrayStart) return null;
        return rawJson.substring(0, lastCompleteObj + 1) + "]}";
    }

    private double parseFlexibleDouble(JsonNode node, double fallback) {
        if (node == null || node.isMissingNode() || node.isNull()) return fallback;
        if (node.isNumber()) return node.asDouble();
        String text = node.asText("").trim().replace(",", ".").replaceAll("[^0-9.-]", "");
        if (text.isEmpty() || "-".equals(text) || ".".equals(text)) return fallback;
        try {
            return Double.parseDouble(text);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private boolean parseFlexibleBoolean(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) return false;
        if (node.isBoolean()) return node.asBoolean();
        String s = node.asText("").trim().toLowerCase();
        return "true".equals(s) || "1".equals(s) || "yes".equals(s) || "oui".equals(s);
    }

    /**
     * Downscales oversized smartphone camera photos (e.g. 4000x3000) to <= 1600px JPEG
     * so Ollama vision encoding stays fast and within GPU VRAM limits.
     */
    protected byte[] optimizeImageBytes(byte[] rawBytes) {
        try {
            BufferedImage original = ImageIO.read(new ByteArrayInputStream(rawBytes));
            if (original == null) {
                return rawBytes;
            }
            int w = original.getWidth();
            int h = original.getHeight();
            if (Math.max(w, h) <= MAX_IMAGE_DIMENSION && rawBytes.length <= 950_000) {
                return rawBytes;
            }

            double scale = Math.min(1.0, (double) MAX_IMAGE_DIMENSION / Math.max(w, h));
            int targetW = Math.max(1, (int) Math.round(w * scale));
            int targetH = Math.max(1, (int) Math.round(h * scale));

            BufferedImage resized = new BufferedImage(targetW, targetH, BufferedImage.TYPE_INT_RGB);
            Graphics2D g2d = resized.createGraphics();
            g2d.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g2d.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g2d.drawImage(original, 0, 0, targetW, targetH, Color.WHITE, null);
            g2d.dispose();

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(resized, "jpg", out);
            return out.toByteArray();
        } catch (Exception e) {
            return rawBytes;
        }
    }

    private void cleanupExpiredJobs() {
        long cutoff = System.currentTimeMillis() - JOB_TTL_MS;
        jobs.entrySet().removeIf(entry -> entry.getValue().createdAt < cutoff);
    }

    public static class ReceiptAnalysisJob {
        private final String jobId;
        private final Long householdId;
        private final long createdAt;
        private volatile String status = "PROCESSING";
        private volatile String stage = "En file d'attente...";
        private volatile ParsedReceiptDto result;
        private volatile String errorMessage;

        public ReceiptAnalysisJob(String jobId, Long householdId, long createdAt) {
            this.jobId = jobId;
            this.householdId = householdId;
            this.createdAt = createdAt;
        }

        public void setStage(String stage) {
            this.stage = stage;
        }

        public void complete(ParsedReceiptDto result) {
            this.result = result;
            this.status = "COMPLETED";
            this.stage = "Terminé";
        }

        public void fail(String errorMessage) {
            this.errorMessage = errorMessage;
            this.status = "FAILED";
            this.stage = "Échec";
        }

        public ReceiptAnalysisJobView toView() {
            int elapsedSec = (int) Math.max(0, (System.currentTimeMillis() - createdAt) / 1000L);
            return new ReceiptAnalysisJobView(jobId, status, stage, result, errorMessage, elapsedSec);
        }
    }

    public record ReceiptAnalysisJobView(
            String jobId,
            String status,
            String stage,
            ParsedReceiptDto result,
            String errorMessage,
            int elapsedSeconds
    ) {}
}
