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

    private static final int MAX_IMAGE_WIDTH = 1400;
    private static final int MAX_IMAGE_HEIGHT = 2600;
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
      "subtotalBeforeTaxes": 98.45,
      "totalReceiptTaxes": 2.29,
      "receiptReportedItemCount": 8,
      "items": [
        {
          "lineNumber": 1,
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

                job.setStage("Lecture de chaque ligne du reçu par l'IA...");
                ParsedReceiptDto result = parseReceiptBytesWithProgress(optimizedBytes, job);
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
        return parseReceiptBytesWithProgress(imageBytes, null);
    }

    protected ParsedReceiptDto parseReceiptBytesWithProgress(byte[] imageBytes, ReceiptAnalysisJob job) {
        String base64Image = Base64.getEncoder().encodeToString(imageBytes);

        String promptText = """
        Carefully read EVERY SINGLE LINE of this grocery receipt image from top to bottom (including Costco, IGA, Maxi, Metro, Super C, etc.).
        CRITICAL INSTRUCTIONS FOR ZERO MISSING ITEMS:
        1. Identify the storeName at the top of the receipt.
        2. Read the receipt STRICTLY line by line without skipping ANY line between the first item and the subtotal! Do NOT stop early and do NOT skip dense adjacent rows.
        3. On Costco receipts, lines often start with a prefix letter or SKU number (e.g. 'E 1234567 ITEM NAME  19.99 FP' or '1234567 ITEM NAME  8.99'). Keep the item name (strip the SKU code) and extract its exact price.
        4. Watch out for trailing-minus discounts (e.g. '0000123 /1234567  4.00-' or 'RABAIS'), deposits ('CONSIGNE' / 'ENV'), and multi-line/weighted items ('2 @ 4.99'). Treat each separate priced line (including CONSIGNE and RABAIS with negative prices) as an item in `items` and number them sequentially with `lineNumber`.
        5. Determine `taxable` from tax flags next to the price (e.g., FP, TP, G, A, B, * = true; none or E = false).
        6. Extract `subtotalBeforeTaxes` (look for SUBTOTAL / SOUS-TOTAL) and `totalReceiptTaxes` (sum of TPS/TVQ/GST/QST, or final total minus subtotal).
        7. Extract `receiptReportedItemCount` if printed near the bottom (e.g. 'NOMBRE D'ARTICLES VENDUS 8' or 'TOTAL NUMBER OF ITEMS SOLD 8').
        8. Double-check that the sum of your extracted `items` prices equals `subtotalBeforeTaxes` AND your item count matches `receiptReportedItemCount`!
        """;

        String finalPrompt = promptText + "\n\nIMPORTANT: Return ONLY raw valid JSON matching this exact structure:\n" + RECEIPT_JSON_SCHEMA;
        String cleanJson = ollamaClientService.chatJson(finalPrompt, base64Image, 0.05);
        ParsedReceiptDto firstPass = parseJsonTolerantly(cleanJson);

        if (!needsVerificationPass(firstPass)) {
            return firstPass;
        }

        // Targeted 2nd pass: show the AI what it extracted vs expected subtotal/count to recover missing lines
        try {
            if (job != null) {
                job.setStage("Vérification du sous-total et des lignes manquantes...");
            }
            ParsedReceiptDto verified = runVerificationPass(base64Image, firstPass);
            return pickMoreAccurateResult(firstPass, verified);
        } catch (Exception e) {
            System.err.println("Verification pass skipped/failed cleanly: " + e.getMessage());
            return firstPass;
        }
    }

    protected boolean needsVerificationPass(ParsedReceiptDto dto) {
        if (dto == null || dto.getItems() == null) return false;
        double itemsSum = sumItems(dto.getItems());
        Double subtotal = dto.getSubtotalBeforeTaxes();
        Integer reportedCount = dto.getReceiptReportedItemCount();

        boolean subtotalOff = subtotal != null && subtotal > 0 && Math.abs(subtotal - itemsSum) > 0.15;
        boolean countShort = reportedCount != null && reportedCount > 0 && dto.getItems().size() < reportedCount;
        return subtotalOff || countShort;
    }

    private ParsedReceiptDto runVerificationPass(String base64Image, ParsedReceiptDto firstPass) {
        double extractedSum = Math.round(sumItems(firstPass.getItems()) * 100.0) / 100.0;
        StringBuilder summary = new StringBuilder();
        for (int i = 0; i < firstPass.getItems().size(); i++) {
            ReceiptItem it = firstPass.getItems().get(i);
            summary.append(i + 1).append(". ")
                    .append(it.getName()).append(" = ")
                    .append(String.format(Locale.US, "%.2f", it.getPrice() != null ? it.getPrice() : 0.0))
                    .append("\n");
        }

        StringBuilder discrepancy = new StringBuilder();
        discrepancy.append(String.format(Locale.US,
                "Your previous pass extracted %d item(s) summing to %.2f.",
                firstPass.getItems().size(), extractedSum));
        if (firstPass.getSubtotalBeforeTaxes() != null && firstPass.getSubtotalBeforeTaxes() > 0) {
            discrepancy.append(String.format(Locale.US,
                    " However, the receipt SUBTOTAL is %.2f (difference: %.2f).",
                    firstPass.getSubtotalBeforeTaxes(),
                    firstPass.getSubtotalBeforeTaxes() - extractedSum));
        }
        if (firstPass.getReceiptReportedItemCount() != null && firstPass.getReceiptReportedItemCount() > 0) {
            discrepancy.append(" The receipt reports ")
                    .append(firstPass.getReceiptReportedItemCount())
                    .append(" item(s) sold.");
        }

        String verifyPrompt = """
        RECEIPT AUDIT / MISSING ITEMS RECOVERY:
        %s

        Previously extracted lines:
        %s

        Look again VERY CAREFULLY at every line on the receipt image from the very first item down to the subtotal.
        Find ANY skipped/missing items, deposits, discounts (e.g. '4.00-' -> -4.00), or misread prices so that ALL lines from the receipt are included and the sum matches the receipt subtotal.
        Return ONLY the COMPLETE corrected JSON (containing ALL items, both previously found and newly recovered) matching this schema:
        %s
        """.formatted(discrepancy.toString(), summary.toString(), RECEIPT_JSON_SCHEMA);

        String retryJson = ollamaClientService.chatJson(verifyPrompt, base64Image, 0.05);
        ParsedReceiptDto secondPass = parseJsonTolerantly(retryJson);
        // Carry over metadata if second pass omitted it
        if (secondPass.getSubtotalBeforeTaxes() == null) {
            secondPass.setSubtotalBeforeTaxes(firstPass.getSubtotalBeforeTaxes());
        }
        if (secondPass.getReceiptReportedItemCount() == null) {
            secondPass.setReceiptReportedItemCount(firstPass.getReceiptReportedItemCount());
        }
        return secondPass;
    }

    protected ParsedReceiptDto pickMoreAccurateResult(ParsedReceiptDto first, ParsedReceiptDto second) {
        if (second == null || second.getItems() == null || second.getItems().isEmpty()) {
            return first;
        }
        Double subtotal = first.getSubtotalBeforeTaxes() != null
                ? first.getSubtotalBeforeTaxes()
                : second.getSubtotalBeforeTaxes();

        if (subtotal != null && subtotal > 0) {
            double errFirst = Math.abs(subtotal - sumItems(first.getItems()));
            double errSecond = Math.abs(subtotal - sumItems(second.getItems()));
            if (errSecond + 0.05 < errFirst) {
                return second;
            }
            if (Math.abs(errSecond - errFirst) <= 0.05 && second.getItems().size() >= first.getItems().size()) {
                return second;
            }
            return first;
        }

        Integer expectedCount = first.getReceiptReportedItemCount() != null
                ? first.getReceiptReportedItemCount()
                : second.getReceiptReportedItemCount();
        if (expectedCount != null && expectedCount > 0) {
            int diffFirst = Math.abs(expectedCount - first.getItems().size());
            int diffSecond = Math.abs(expectedCount - second.getItems().size());
            if (diffSecond <= diffFirst) {
                return second;
            }
        }
        return second.getItems().size() >= first.getItems().size() ? second : first;
    }

    private double sumItems(List<ReceiptItem> items) {
        if (items == null) return 0.0;
        return items.stream()
                .mapToDouble(i -> i.getPrice() != null ? i.getPrice() : 0.0)
                .sum();
    }

    protected ParsedReceiptDto parseJsonTolerantly(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            throw new RuntimeException("L'IA locale a retourné une réponse vide.");
        }
        try {
            return mapJsonTree(objectMapper.readTree(rawJson));
        } catch (Exception primaryErr) {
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

        Double subtotal = root.has("subtotalBeforeTaxes") && !root.path("subtotalBeforeTaxes").isNull()
                ? parseFlexibleDouble(root.path("subtotalBeforeTaxes"), -1.0)
                : -1.0;
        dto.setSubtotalBeforeTaxes(subtotal > 0 ? subtotal : null);

        if (root.has("receiptReportedItemCount") && !root.path("receiptReportedItemCount").isNull()) {
            int cnt = (int) Math.round(parseFlexibleDouble(root.path("receiptReportedItemCount"), 0.0));
            dto.setReceiptReportedItemCount(cnt > 0 ? cnt : null);
        }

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
        String raw = node.asText("").trim().replace(",", ".");
        boolean trailingMinus = raw.endsWith("-");
        String cleaned = raw.replaceAll("[^0-9.-]", "");
        if (cleaned.endsWith("-")) {
            cleaned = "-" + cleaned.substring(0, cleaned.length() - 1);
        } else if (trailingMinus && !cleaned.startsWith("-")) {
            cleaned = "-" + cleaned;
        }
        if (cleaned.isEmpty() || "-".equals(cleaned) || ".".equals(cleaned)) return fallback;
        try {
            return Double.parseDouble(cleaned);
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
     * Preserves narrow vertical receipt width up to 1400px (and height up to 2600px)
     * so small dense receipt text stays legible while bounding total image size.
     */
    protected byte[] optimizeImageBytes(byte[] rawBytes) {
        try {
            BufferedImage original = ImageIO.read(new ByteArrayInputStream(rawBytes));
            if (original == null) {
                return rawBytes;
            }
            int w = original.getWidth();
            int h = original.getHeight();
            if (w <= MAX_IMAGE_WIDTH && h <= MAX_IMAGE_HEIGHT && rawBytes.length <= 1_600_000) {
                return rawBytes;
            }

            double scale = Math.min(1.0, Math.min((double) MAX_IMAGE_WIDTH / w, (double) MAX_IMAGE_HEIGHT / h));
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
