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

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.*;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

@Service
public class ReceiptParserService {

    private static final int MAX_IMAGE_WIDTH = 1600;
    private static final int MAX_IMAGE_HEIGHT = 3200;
    private static final int MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
    private static final long MAX_UPLOAD_PIXELS = 40_000_000L;
    private static final float JPEG_QUALITY = 0.92f;
    private static final long JOB_TTL_MS = 30 * 60 * 1000L;

    @Autowired
    private OllamaClientService ollamaClientService;

    @Autowired(required = false)
    private ReceiptOcrService receiptOcrService;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    private final ExecutorService executor = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16), r -> {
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

    @Autowired
    private ReceiptDraftService drafts;

    public String startAsyncAnalysis(MultipartFile file, com.couple.taskmanager.model.Household household) throws IOException {
        Long householdId = household.getId();
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Le fichier image du reçu est vide.");
        }
        checkUploadSize(file);
        cleanupExpiredJobs();

        byte[] rawBytes = file.getBytes();
        String jobId = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        ReceiptAnalysisJob job = new ReceiptAnalysisJob(jobId, householdId, now);
        Long draftId = drafts.begin(household);
        jobs.put(jobId, job);

        try {
            executor.submit(() -> {
                try {
                    job.setStage("Préparation de l'image...");
                    byte[] optimizedBytes = optimizeImageBytes(rawBytes);

                    job.setStage("Lecture de chaque ligne du reçu par l'IA...");
                    ParsedReceiptDto result = parseReceiptBytesWithProgress(optimizedBytes, job);
                    drafts.finish(draftId, householdId, result);
                    job.complete(result);
                } catch (Exception e) {
                    String msg = e.getMessage() != null && !e.getMessage().isBlank()
                            ? e.getMessage()
                            : "Erreur lors de l'analyse du reçu par l'IA locale.";
                    job.fail(msg);
                    drafts.finish(draftId, householdId, null);
                }
            });
        } catch (RejectedExecutionException e) {
            jobs.remove(jobId);
            drafts.finish(draftId, householdId, null);
            throw new IllegalStateException("La file d’analyse des reçus est pleine.", e);
        }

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
        checkUploadSize(file);
        byte[] optimizedBytes = optimizeImageBytes(file.getBytes());
        return parseReceiptBytes(optimizedBytes);
    }

    protected ParsedReceiptDto parseReceiptBytes(byte[] imageBytes) {
        return parseReceiptBytesWithProgress(imageBytes, null);
    }

    protected ParsedReceiptDto parseReceiptBytesWithProgress(byte[] imageBytes, ReceiptAnalysisJob job) {
        if (receiptOcrService != null && receiptOcrService.isEnabled()) {
            try {
                if (job != null) {
                    job.setStage("Lecture OCR haute précision des lignes du reçu...");
                }
                ReceiptOcrService.OcrExtractionResult ocrResult = receiptOcrService.extractStructuredLines(imageBytes);
                if (ocrResult != null && ocrResult.hasUsableText()) {
                    if (job != null) {
                        job.setStage("Structuration IA des articles (" + ocrResult.lineCount() + " lignes lues)...");
                    }
                    return parseFromOcrText(ocrResult.reconstructedText(), job);
                }
            } catch (OllamaClientService.OllamaException ollamaEx) {
                throw ollamaEx;
            } catch (Exception e) {
                System.err.println("OCR-first pipeline failed, falling back to direct vision: " + e.getMessage());
            }
        }

        if (job != null) {
            job.setStage("Lecture directe de l'image par l'IA...");
        }
        return parseViaDirectVision(imageBytes, job);
    }

    protected ParsedReceiptDto parseFromOcrText(String ocrText, ReceiptAnalysisJob job) {
        String prompt = buildOcrStructuringPrompt(ocrText);
        String cleanJson = ollamaClientService.chatJson(prompt, null, 0.05);
        ParsedReceiptDto firstPass = parseJsonTolerantly(cleanJson);

        if (!needsVerificationPass(firstPass)) {
            return firstPass;
        }

        try {
            if (job != null) {
                job.setStage("Vérification du sous-total et des lignes manquantes...");
            }
            ParsedReceiptDto verified = runOcrVerificationPass(ocrText, firstPass);
            return pickMoreAccurateResult(firstPass, verified);
        } catch (Exception e) {
            System.err.println("OCR verification pass skipped cleanly: " + e.getMessage());
            return firstPass;
        }
    }

    private ParsedReceiptDto parseViaDirectVision(byte[] imageBytes, ReceiptAnalysisJob job) {
        String base64Image = Base64.getEncoder().encodeToString(imageBytes);

        String promptText = """
        Carefully read EVERY SINGLE LINE of this grocery receipt image from top to bottom (including Costco, IGA, Maxi, Metro, Super C, etc.).
        CRITICAL INSTRUCTIONS FOR ZERO MISSING ITEMS:
        1. Identify the storeName at the top of the receipt.
        2. Read the receipt STRICTLY line by line without skipping ANY line between the first item and the subtotal! Do NOT stop early and do NOT skip dense adjacent rows.
        3. On Costco receipts, lines often start with a prefix letter or SKU number (e.g. 'E 1234567 ITEM NAME  19.99 FP' or '1234567 ITEM NAME  8.99'). Keep the item name (strip the SKU code) and extract its exact price.
        4. Watch out for trailing-minus discounts (e.g. '0000123 /1234567  4.00-' or 'TPD') and deposits ('CONSIGNE' / 'ENV'). Include trailing-minus lines as negative-price items. Note that left-indented 'Rabais X.XX' lines without a right-column price on Super C/Metro/IGA receipts are informational only (already included in the item price above).
        5. Default `taxable` to false unless an explicit tax flag appears next to the price or on the item's tax column (e.g., FP, TP, TPD, GP, G, * = true).
        6. Extract `subtotalBeforeTaxes` (look for SUBTOTAL / SOUS-TOTAL) and `totalReceiptTaxes` (sum of TPS/TVQ/GST/QST, or final total minus subtotal).
        7. Extract `receiptReportedItemCount` if printed near the bottom (e.g. 'NOMBRE D'ARTICLES VENDUS 8' or 'Nombre d'articles: 22').
        8. Double-check that the sum of your extracted `items` prices equals `subtotalBeforeTaxes`!
        """;

        String finalPrompt = promptText + "\n\nIMPORTANT: Return ONLY raw valid JSON matching this exact structure:\n" + RECEIPT_JSON_SCHEMA;
        String cleanJson = ollamaClientService.chatJson(finalPrompt, base64Image, 0.05);
        ParsedReceiptDto firstPass = parseJsonTolerantly(cleanJson);

        if (!needsVerificationPass(firstPass)) {
            return firstPass;
        }

        try {
            if (job != null) {
                job.setStage("Vérification du sous-total et des lignes manquantes...");
            }
            ParsedReceiptDto verified = runVisionVerificationPass(base64Image, firstPass);
            return pickMoreAccurateResult(firstPass, verified);
        } catch (Exception e) {
            System.err.println("Verification pass skipped/failed cleanly: " + e.getMessage());
            return firstPass;
        }
    }

    private String buildOcrStructuringPrompt(String ocrText) {
        return """
        You are parsing OCR-extracted lines from a Quebec/Canada grocery receipt (Costco, Super C, IGA, Maxi, Metro, etc.).
        Each row preserves left-to-right column structure, and the right-most final amount column is marked with `==> RIGHT_COL: VALUE`.

        STRICT RULES FOR ZERO ERRORS:
        1. storeName: Extract the store name from the top lines (e.g. "Super C", "Costco", "IGA", "Maxi", "Metro").
        2. Skip address, phone, loyalty card, and department category headers (e.g. "EPICERIE", "FRUIT/LEGUME", "PRODUIT LAIT", "POISSON CON.").
        3. ONLY the value after `==> RIGHT_COL:` is the final price paid for that item line!
           - NEVER use a unit price or per-kg rate from the left side (e.g. from `2 @ $1.25 ==> RIGHT_COL: 2.50`, price is 2.50; from `0.060 kg @ $6.59/kg ==> RIGHT_COL: 0.40`, price is 0.40).
        4. Multi-line items: If a line has an item name WITHOUT `==> RIGHT_COL:` (or ends with a column flag like `| FP`), and the next line has quantity/weight + `==> RIGHT_COL: PRICE`, combine them into ONE item using that item name (strip Costco SKU codes like 'E 1234567 ') and that RIGHT_COL price.
        5. Discounts:
           - Left-only notes like `Rabais 0.50` (with NO `==> RIGHT_COL:`) on Super C / Metro / IGA receipts are informational savings ONLY — the item price above ALREADY includes the discount! Do NOT create a negative item for them.
           - Lines WITH `==> RIGHT_COL: 4.00-` (trailing minus `-`, e.g. Costco `/1234567 ==> RIGHT_COL: 4.00-`) ARE real deductions — include them as an item with a NEGATIVE price (e.g. -4.00).
        6. Deposits (`CONSIGNE` / `ENV`) with a RIGHT_COL price are positive items.
        7. STOP extracting items at `SOUS-TOTAL` / `SUBTOTAL`. Ignore bottom savings summaries (`Vos économies`, `Rabais ==> RIGHT_COL: 10.78`) and loyalty points.
        8. taxable: DEFAULT `taxable` to `false` for all food/grocery items! Set `taxable: true` ONLY when an explicit standalone tax code (`FP`, `TP`, `TPD`, `GP`, `G`, `*`) appears literally in the right column or `| CODE` tax column of that item's line(s). NEVER infer `taxable: true` from a food name (e.g., `IRRS.CREVETTES T` is NOT taxed unless an explicit tax flag sits in its right/tax column).
        9. totalReceiptTaxes = sum of the RIGHT_COL amounts on TPS/GST + TVQ/QST lines (never use the left-hand taxable base figure).
        10. subtotalBeforeTaxes = RIGHT_COL value on `SOUS-TOTAL` / `SUBTOTAL`. Verify that the sum of extracted `items[].price` matches `subtotalBeforeTaxes`.

        OCR LINES:
        %s

        IMPORTANT: Return ONLY raw valid JSON matching this exact structure:
        %s
        """.formatted(ocrText, RECEIPT_JSON_SCHEMA);
    }

    protected boolean needsVerificationPass(ParsedReceiptDto dto) {
        if (dto == null || dto.getItems() == null) return false;
        double itemsSum = sumItems(dto.getItems());
        Double subtotal = dto.getSubtotalBeforeTaxes();
        Integer reportedCount = dto.getReceiptReportedItemCount();

        if (subtotal != null && subtotal > 0) {
            return Math.abs(subtotal - itemsSum) > 0.15;
        }
        return reportedCount != null && reportedCount > 0 && dto.getItems().size() < reportedCount;
    }

    private ParsedReceiptDto runOcrVerificationPass(String ocrText, ParsedReceiptDto firstPass) {
        String verifyPrompt = """
        RECEIPT AUDIT / RECONCILIATION:
        %s

        Previously extracted lines:
        %s

        Re-read the OCR lines carefully from top to `SOUS-TOTAL` / `SUBTOTAL`.
        Check for any missed `==> RIGHT_COL:` price lines, merged multi-line items using the wrong price, or missed trailing-minus discounts (`4.00-` -> -4.00), while NOT double-counting left-only `Rabais X.XX` notes.
        OCR LINES:
        %s

        Return ONLY the COMPLETE corrected JSON matching this schema:
        %s
        """.formatted(
                buildDiscrepancySummary(firstPass),
                buildExtractedLinesSummary(firstPass),
                ocrText,
                RECEIPT_JSON_SCHEMA
        );

        String retryJson = ollamaClientService.chatJson(verifyPrompt, null, 0.05);
        ParsedReceiptDto secondPass = parseJsonTolerantly(retryJson);
        preserveAuditMetadata(firstPass, secondPass);
        return secondPass;
    }

    private ParsedReceiptDto runVisionVerificationPass(String base64Image, ParsedReceiptDto firstPass) {
        String verifyPrompt = """
        RECEIPT AUDIT / MISSING ITEMS RECOVERY:
        %s

        Previously extracted lines:
        %s

        Look again VERY CAREFULLY at every line on the receipt image from the very first item down to the subtotal.
        Find ANY skipped/missing items, deposits, discounts (e.g. '4.00-' -> -4.00), or misread prices so that ALL lines from the receipt are included and the sum matches the receipt subtotal.
        Return ONLY the COMPLETE corrected JSON (containing ALL items, both previously found and newly recovered) matching this schema:
        %s
        """.formatted(buildDiscrepancySummary(firstPass), buildExtractedLinesSummary(firstPass), RECEIPT_JSON_SCHEMA);

        String retryJson = ollamaClientService.chatJson(verifyPrompt, base64Image, 0.05);
        ParsedReceiptDto secondPass = parseJsonTolerantly(retryJson);
        preserveAuditMetadata(firstPass, secondPass);
        return secondPass;
    }

    private String buildExtractedLinesSummary(ParsedReceiptDto firstPass) {
        StringBuilder summary = new StringBuilder();
        for (int i = 0; i < firstPass.getItems().size(); i++) {
            ReceiptItem it = firstPass.getItems().get(i);
            summary.append(i + 1).append(". ")
                    .append(it.getName()).append(" = ")
                    .append(String.format(Locale.US, "%.2f", it.getPrice() != null ? it.getPrice() : 0.0))
                    .append("\n");
        }
        return summary.toString();
    }

    private String buildDiscrepancySummary(ParsedReceiptDto firstPass) {
        double extractedSum = Math.round(sumItems(firstPass.getItems()) * 100.0) / 100.0;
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
        return discrepancy.toString();
    }

    private void preserveAuditMetadata(ParsedReceiptDto firstPass, ParsedReceiptDto secondPass) {
        if (secondPass.getSubtotalBeforeTaxes() == null) {
            secondPass.setSubtotalBeforeTaxes(firstPass.getSubtotalBeforeTaxes());
        }
        if (secondPass.getReceiptReportedItemCount() == null) {
            secondPass.setReceiptReportedItemCount(firstPass.getReceiptReportedItemCount());
        }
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
        if (rawJson == null || rawJson.isBlank() || rawJson.length() > 128_000) {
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
            throw new RuntimeException("L'IA locale n'a pas pu structurer le reçu en JSON valide.");
        }
    }

    private ParsedReceiptDto mapJsonTree(JsonNode root) {
        if (root == null || !root.isObject()) {
            throw new RuntimeException("Réponse JSON invalide de l'IA locale.");
        }

        ParsedReceiptDto dto = new ParsedReceiptDto();
        String store = root.path("storeName").asText("").trim();
        dto.setStoreName(store.isEmpty() ? "Magasin" : limitReceiptText(store));
        dto.setTotalReceiptTaxes(parseFlexibleDouble(root.path("totalReceiptTaxes"), 0.0));

        Double subtotal = root.has("subtotalBeforeTaxes") && !root.path("subtotalBeforeTaxes").isNull()
                ? parseFlexibleDouble(root.path("subtotalBeforeTaxes"), -1.0)
                : -1.0;
        dto.setSubtotalBeforeTaxes(subtotal > 0 ? subtotal : null);

        if (root.has("receiptReportedItemCount") && !root.path("receiptReportedItemCount").isNull()) {
            int cnt = (int) Math.round(parseFlexibleDouble(root.path("receiptReportedItemCount"), 0.0));
            dto.setReceiptReportedItemCount(cnt > 0 && cnt <= 250 ? cnt : null);
        }

        List<ReceiptItem> items = new ArrayList<>();
        JsonNode itemsNode = root.path("items");
        if (itemsNode.isArray()) {
            if (itemsNode.size() > 250) throw new IllegalArgumentException("Trop d’articles détectés.");
            for (JsonNode n : itemsNode) {
                String name = n.path("name").asText("").trim();
                if (name.isEmpty()) continue;
                ReceiptItem item = new ReceiptItem();
                item.setName(limitReceiptText(name));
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
        if (node.isNumber()) return limitReceiptAmount(node.asDouble(), fallback);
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
            return limitReceiptAmount(Double.parseDouble(cleaned), fallback);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private double limitReceiptAmount(double amount, double fallback) {
        return Double.isFinite(amount) && Math.abs(amount) <= 100_000 ? amount : fallback;
    }

    private String limitReceiptText(String value) {
        return value.substring(0, Math.min(value.length(), 255));
    }

    private void checkUploadSize(MultipartFile file) {
        if (file.getSize() > MAX_UPLOAD_BYTES) {
            throw new IllegalArgumentException("Le fichier image du reçu est trop volumineux.");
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
        try (var input = new javax.imageio.stream.MemoryCacheImageInputStream(new ByteArrayInputStream(rawBytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) return rawBytes;
            var reader = readers.next();
            BufferedImage original;
            try {
                reader.setInput(input, true, true);
                if ((long) reader.getWidth(0) * reader.getHeight(0) > MAX_UPLOAD_PIXELS) {
                    throw new IllegalArgumentException("L’image du reçu comporte trop de pixels.");
                }
                original = reader.read(0);
            } finally {
                reader.dispose();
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
            g2d.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g2d.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g2d.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g2d.drawImage(original, 0, 0, targetW, targetH, Color.WHITE, null);
            g2d.dispose();

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpg");
            if (writers.hasNext()) {
                ImageWriter writer = writers.next();
                try (MemoryCacheImageOutputStream ios = new MemoryCacheImageOutputStream(out)) {
                    writer.setOutput(ios);
                    ImageWriteParam param = writer.getDefaultWriteParam();
                    if (param.canWriteCompressed()) {
                        param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                        param.setCompressionQuality(JPEG_QUALITY);
                    }
                    writer.write(null, new IIOImage(resized, null, null), param);
                } finally {
                    writer.dispose();
                }
            } else {
                ImageIO.write(resized, "jpg", out);
            }
            return out.toByteArray();
        } catch (IllegalArgumentException e) {
            throw e;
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
