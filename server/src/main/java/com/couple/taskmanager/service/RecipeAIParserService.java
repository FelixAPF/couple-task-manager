package com.couple.taskmanager.service;

import com.couple.taskmanager.model.dto.RecipeDto;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class RecipeAIParserService {

    @Value("${gemini.api.key}")
    private String apiKey;

    @Value("${gemini.imagen.url}")
    private String imagenUrl;

    @Value("${app.base-url}")
    private String baseUrl;

    @Value("${flaresolverr.api.url:http://192.168.2.100:8191/v1}")
    private String flaresolverrUrl;

    @Autowired
    private IFileService fileService;

    @Autowired
    private OllamaClientService ollamaClientService;

    @Autowired(required = false)
    private GeminiUsageService geminiUsageService;

    private final RestTemplate restTemplate = new RestTemplate();

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

    private static final String IMPORT_JSON_SCHEMA = """
            {
                "name": "Recipe Title",
                "description": "Summary and preparation instructions",
                "category": "AUTRE",
                "basePortionRatio": 2,
                "imageUrl": "extracted_image_url_from_source_or_null",
                "ingredients": [
                    {
                        "name": "Ingredient name",
                        "quantity": 1.5,
                        "unit": "cup/ml/g"
                    }
                ]
            }
            """;

    private static final String GENERATE_JSON_ARRAY_SCHEMA = """
            [
                {
                    "name": "Recipe Title",
                    "description": "Summary and preparation instructions",
                    "category": "AUTRE",
                    "basePortionRatio": 2,
                    "imageUrl": null,
                    "ingredients": [
                        {
                            "name": "Ingredient name",
                            "quantity": 1.5,
                            "unit": "cup/ml/g"
                        }
                    ]
                }
            ]
            """;

    public RecipeDto parseRecipe(MultipartFile file) throws IOException {
        String mimeType = file.getContentType() != null ? file.getContentType() : "application/octet-stream";

        if (mimeType.startsWith("video")) {
            throw new RuntimeException("Video recipe import is not supported by the local AI model. Please upload a screenshot or photo instead.");
        }

        String base64Image = Base64.getEncoder().encodeToString(file.getBytes());
        String promptText = "Analyze this image. Extract recipe data. Translate to French. Output STRICT JSON. " +
                "Extract the preparation guide in the description. Make sure to estimate how many people this recipe will feed under basePortionRatio. " +
                "Set category to ONE OF: PATES, SANDWICH, BURGER, VIANDE, SANTE, SALADE, POULET, BOEUF, WRAP, SOUPE, FRUITS_DE_MER, ENTREE, POISSON, TREMPETTE, AUTRE. " +
                "Make sure that ingredients start with capital letters. Try to extract a valid imageUrl if visible, otherwise set to null.";

        return processSingleRecipeImage(callOllamaSingle(promptText, base64Image, 0.2), "RECIPE_IMPORT_IMAGE");
    }

    public RecipeDto parseRecipeFromUrl(String urlString) {
        try {
            Document doc = fetchDocument(urlString);

            // 1. Fast, 100% exact path: parse JSON-LD directly in Java
            RecipeDto jsonLdRecipe = parseRecipeFromJsonLd(doc);
            if (jsonLdRecipe != null) {
                return processSingleRecipeImage(jsonLdRecipe, "RECIPE_IMPORT_URL");
            }

            // 2. Fallback: scrape raw text for sites without JSON-LD
            StringBuilder sb = new StringBuilder();
            sb.append(doc.body().text()).append("\n\nIMAGES FOUND ON PAGE:\n");
            doc.select("img").forEach(img -> {
                String src = img.absUrl("src");
                if (!src.isEmpty()) sb.append(src).append("\n");
            });

            String pageText = sb.toString();
            if (pageText.isBlank()) {
                throw new RuntimeException("Could not scrape recipe content from URL.");
            }

            String trimmedContent = pageText.substring(0, Math.min(pageText.length(), 4096));
            String prompt = """
            I have scraped text and image URLs from a recipe link (%s).
            1. Analyze the TEXT below.
            2. Extract the recipe data including the BEST image URL found in the list.
            3. Translate to French. Keep instructions concise and direct.
            4. Map it EXACTLY to the provided JSON structure (no extra fields or commentary).
            5. Set category to ONE OF: PATES, SANDWICH, BURGER, VIANDE, SANTE, SALADE, POULET, BOEUF, WRAP, SOUPE, FRUITS_DE_MER, ENTREE, POISSON, TREMPETTE, AUTRE.
            6. Make sure that ingredients start with capital letters.
            7. Estimate how many people this meal will fill under basePortionRatio.

            PAGE CONTENT:
            %s
            """.formatted(urlString, trimmedContent);

            return processSingleRecipeImage(callOllamaSingle(prompt, null, 0.2), "RECIPE_IMPORT_URL");
        } catch (Exception e) {
            e.printStackTrace();
            throw new RuntimeException("Smart Import Failed: " + e.getMessage(), e);
        }
    }

    private Document fetchDocument(String urlString) throws IOException {
        try {
            // Fast path (~200ms): standard Jsoup with clean headers
            return Jsoup.connect(urlString)
                    .userAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    .header("Accept-Language", "fr-CA,fr;q=0.9,en-US;q=0.8,en;q=0.7")
                    .timeout(10_000)
                    .get();
        } catch (org.jsoup.HttpStatusException e) {
            if (e.getStatusCode() == 403 || e.getStatusCode() == 503) {
                System.out.println("Jsoup blocked (" + e.getStatusCode() + ") on " + urlString + " — falling back to FlareSolverr...");
                return fetchDocumentViaFlareSolverr(urlString);
            }
            throw e;
        }
    }

    private Document fetchDocumentViaFlareSolverr(String urlString) {
        try {
            Map<String, Object> payload = new HashMap<>();
            payload.put("cmd", "request.get");
            payload.put("url", urlString);
            payload.put("maxTimeout", 60000);

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            var entity = new HttpEntity<>(payload, headers);

            ResponseEntity<String> response = restTemplate.postForEntity(flaresolverrUrl, entity, String.class);
            JsonNode root = objectMapper.readTree(response.getBody());

            if (!"ok".equalsIgnoreCase(root.path("status").asText())) {
                throw new RuntimeException("FlareSolverr failed: " + root.path("message").asText());
            }

            String html = root.path("solution").path("response").asText("");
            if (html.isBlank()) {
                throw new RuntimeException("FlareSolverr returned empty HTML.");
            }

            return Jsoup.parse(html, urlString);
        } catch (Exception e) {
            throw new RuntimeException("FlareSolverr fallback error: " + e.getMessage(), e);
        }
    }

    private RecipeDto parseRecipeFromJsonLd(Document doc) {
        for (Element script : doc.select("script[type=application/ld+json]")) {
            String json = script.data().trim();
            if (json.isEmpty()) continue;

            try {
                JsonNode root = objectMapper.readTree(json);
                JsonNode recipeNode = findRecipeNode(root);
                if (recipeNode == null) continue;

                String name = recipeNode.path("name").asText("").trim();
                if (name.isEmpty()) continue;

                // Description + preparation instructions
                StringBuilder desc = new StringBuilder();
                String summary = recipeNode.path("description").asText("").trim();
                if (!summary.isEmpty()) desc.append(summary);

                String instructions = extractInstructions(recipeNode.get("recipeInstructions"));
                if (!instructions.isEmpty()) {
                    if (!desc.isEmpty()) desc.append("\n\n");
                    desc.append(instructions);
                }

                // Ingredients (100% exact quantities)
                var ingredients = new java.util.ArrayList<>();
                JsonNode ingArray = recipeNode.get("recipeIngredient");
                if (ingArray != null && ingArray.isArray()) {
                    for (JsonNode ing : ingArray) {
                        Map<String, Object> parsed = parseIngredientLine(ing.asText());
                        if (parsed != null) ingredients.add(parsed);
                    }
                }

                // Image URL
                String imageUrl = extractImageUrl(recipeNode.get("image"));

                // Base portions
                int portions = extractPortions(recipeNode.get("recipeYield"));

                // Tiny 1-second Ollama call ONLY to pick the category enum
                String category = classifyCategoryWithOllama(name, recipeNode.path("recipeCategory").asText(""));

                Map<String, Object> recipeMap = new HashMap<>();
                recipeMap.put("name", name);
                recipeMap.put("description", desc.toString().trim());
                recipeMap.put("category", category);
                recipeMap.put("imageUrl", imageUrl);
                recipeMap.put("basePortionRatio", portions);
                recipeMap.put("ingredients", ingredients);

                return objectMapper.convertValue(recipeMap, RecipeDto.class);
            } catch (Exception ignored) {
                ignored.printStackTrace();
                // Try next script tag
            }
        }
        return null;
    }

    private Map<String, Object> parseIngredientLine(String raw) {
        if (raw == null || raw.isBlank()) return null;

        // Normalize Unicode fractions, French decimal commas, and strip parenthetical dual units like "(15 ounce)"
        String clean = raw.replace("\u00A0", " ")
                .replace("½", " 1/2").replace("¼", " 1/4").replace("¾", " 3/4")
                .replace("⅓", " 1/3").replace("⅔", " 2/3").replace("⅛", " 1/8")
                .replaceAll("(\\d),(\\d)", "$1.$2")
                .replaceAll("\\s*\\([^)]*\\)", "")
                .replaceAll("\\s{2,}", " ")
                .trim();

        if (clean.isEmpty()) return null;

        // Match: [quantity] [optional unit] [optional de/d'/of] [ingredient name]
        java.util.regex.Pattern p = java.util.regex.Pattern.compile(
                "^(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)\\s*" +
                        "(tablespoons?|teaspoons?|tbsp\\.?|tsp\\.?|cups?|tasses?|" +
                        "c\\.\\s*à\\s*soupe|c\\.\\s*à\\s*thé|c\\.\\s*à\\s*s\\.|c\\.\\s*à\\s*t\\.|" +
                        "pounds?|ounces?|lbs?\\.?|oz\\.?|kg|mg|ml|cl|dl|g|l|" +
                        "cans?|boîtes?|jars?|pots?|packages?|paquets?|bags?|sacs?|" +
                        "cloves?|gousses?|slices?|tranches?|stalks?|branches?|sprigs?|bunches?|pinch(?:es)?|pincées?|dash(?:es)?)?\\b\\s*" +
                        "(?:of\\s+|de\\s+|d['’])?(.+)$",
                java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE
        );

        java.util.regex.Matcher m = p.matcher(clean);
        double qty = 1.0;
        String unit = "";
        String ingName = clean;

        if (m.matches()) {
            qty = parseFractionOrDouble(m.group(1));
            unit = m.group(2) != null ? normalizeUnit(m.group(2).trim()) : "";
            ingName = m.group(3).trim();
        }

        if (!ingName.isEmpty()) {
            ingName = ingName.substring(0, 1).toUpperCase() + ingName.substring(1);
        }

        Map<String, Object> ing = new HashMap<>();
        ing.put("name", ingName);
        ing.put("quantity", qty);
        ing.put("unit", unit);
        return ing;
    }

    private String normalizeUnit(String rawUnit) {
        String u = rawUnit.toLowerCase().replace(".", "").trim();
        return switch (u) {
            case "tablespoon", "tablespoons", "tbsp" -> "c. à soupe";
            case "teaspoon", "teaspoons", "tsp" -> "c. à thé";
            case "cup", "cups" -> "tasse";
            case "pound", "pounds", "lbs" -> "lb";
            case "ounce", "ounces" -> "oz";
            case "can", "cans" -> "boîte";
            case "clove", "cloves" -> "gousse";
            case "package", "packages" -> "paquet";
            case "slice", "slices" -> "tranche";
            case "pinch", "pinches" -> "pincée";
            default -> rawUnit;
        };
    }

    private double parseFractionOrDouble(String s) {
        s = s.trim();
        if (s.contains(" ") && s.contains("/")) {
            String[] parts = s.split("\\s+");
            return Double.parseDouble(parts[0]) + parseFractionOrDouble(parts[1]);
        }
        if (s.contains("/")) {
            String[] parts = s.split("/");
            return Double.parseDouble(parts[0]) / Double.parseDouble(parts[1]);
        }
        return Double.parseDouble(s);
    }

    private String extractInstructions(JsonNode node) {
        if (node == null) return "";
        if (node.isTextual()) return node.asText().trim();
        StringBuilder sb = new StringBuilder();
        if (node.isArray()) {
            int step = 1;
            for (JsonNode item : node) {
                if (item.isTextual()) {
                    sb.append(step++).append(". ").append(item.asText().trim()).append("\n");
                } else if (item.has("text")) {
                    sb.append(step++).append(". ").append(item.get("text").asText().trim()).append("\n");
                } else if (item.has("itemListElement")) {
                    if (item.has("name")) sb.append("\n").append(item.get("name").asText()).append(":\n");
                    sb.append(extractInstructions(item.get("itemListElement")));
                }
            }
        }
        return sb.toString().trim();
    }

    private String extractImageUrl(JsonNode node) {
        if (node == null) return null;
        if (node.isTextual()) return node.asText();
        if (node.isObject() && node.has("url")) return node.get("url").asText();
        if (node.isArray() && !node.isEmpty()) return extractImageUrl(node.get(0));
        return null;
    }

    private int extractPortions(JsonNode node) {
        if (node == null) return 4;
        String text = node.isArray() && !node.isEmpty() ? node.get(0).asText() : node.asText();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)").matcher(text);
        return m.find() ? Integer.parseInt(m.group(1)) : 4;
    }

    private String classifyCategoryWithOllama(String recipeName, String rawCategory) {
        try {
            String prompt = "Classify this recipe into ONE category from: " +
                    "PATES, SANDWICH, BURGER, VIANDE, SANTE, SALADE, POULET, BOEUF, WRAP, SOUPE, FRUITS_DE_MER, ENTREE, POISSON, TREMPETTE, AUTRE. " +
                    "Recipe: \"" + recipeName + "\" (Hint: " + rawCategory + "). " +
                    "Return ONLY JSON: {\"category\": \"...\"}";
            String json = ollamaClientService.chatJson(prompt, null, 0.1);
            JsonNode node = objectMapper.readTree(json);
            return node.path("category").asText("AUTRE").toUpperCase();
        } catch (Exception e) {
            return "AUTRE";
        }
    }

    private JsonNode findRecipeNode(JsonNode node) {
        if (node == null) return null;

        if (node.isArray()) {
            for (JsonNode item : node) {
                JsonNode found = findRecipeNode(item);
                if (found != null) return found;
            }
        } else if (node.isObject()) {
            if (node.has("@type")) {
                JsonNode typeNode = node.get("@type");
                if (typeNode.isTextual() && "Recipe".equalsIgnoreCase(typeNode.asText())) {
                    return node;
                }
                if (typeNode.isArray()) {
                    for (JsonNode t : typeNode) {
                        if ("Recipe".equalsIgnoreCase(t.asText())) return node;
                    }
                }
            }
            if (node.has("@graph")) {
                return findRecipeNode(node.get("@graph"));
            }
        }
        return null;
    }

    public List<RecipeDto> generateBulkRecipes(int count, List<String> cuisines) {
        return generateBulkRecipes(count, cuisines, null);
    }

    public List<RecipeDto> generateBulkRecipes(int count, List<String> cuisines, List<String> excludeNames) {
        String randomSeed = java.util.UUID.randomUUID().toString();

        String cuisineRule = "Include a mix of home-cooking-friendly cuisines (e.g., Italian, Mexican, Thai, Greek, American comfort food). ";

        if (cuisines != null && !cuisines.isEmpty()) {
            List<String> validCuisines = cuisines.stream()
                    .filter(c -> c != null && !c.trim().isEmpty())
                    .toList();

            if (!validCuisines.isEmpty()) {
                String joinedCuisines = String.join(" and/or ", validCuisines);
                cuisineRule = "\n\n=== MANDATORY CUISINE RESTRICTION ===\n" +
                        "You are STRICTLY FORBIDDEN from generating any dishes outside of these specific cuisines: " + joinedCuisines + ".\n" +
                        "Every single recipe MUST be " + joinedCuisines + ".\n" +
                        "DO NOT include any unlisted cuisines. If you deviate from " + joinedCuisines + ", the output is completely invalid.\n" +
                        "=====================================\n\n";
            }
        }

        String excludeRule = "";
        if (excludeNames != null && !excludeNames.isEmpty()) {
            excludeRule = "\n\nDo NOT repeat or closely resemble any of these recipes already in the collection:\n"
                    + String.join(", ", excludeNames) + "\n";
        }

        String prompt = "Act as a home cook planning realistic, everyday meals for a family — the kind of food " +
                "people actually cook on a Tuesday night, not restaurant tasting-menu dishes. " +
                "Generate " + count + " distinct, practical recipe ideas using common, easy-to-find grocery-store ingredients. " +
                "\n\nSTRICTLY AVOID: fine-dining or molecular-gastronomy techniques (foams, gels, spherification, sous-vide, " +
                "deconstructed dishes), rare or expensive ingredients (squid ink, truffle, caviar, saffron, exotic game meats), " +
                "and elaborate multi-day preparations. " +
                "\n\nEach recipe should be something a home cook could realistically shop for and make on a weeknight " +
                "(under ~45 minutes active time) or a slightly more involved weekend meal — but always with normal, " +
                "recognizable ingredients (chicken, ground beef, pasta, rice, vegetables, canned goods, etc.). " +
                cuisineRule +
                excludeRule +
                "Vary the recipes across different proteins, cooking methods (baked, pan-fried, slow-cooked, grilled, one-pot), " +
                "and meal types (quick weeknight, comforting, light/healthy, kid-friendly, meal-prep friendly) so they don't " +
                "feel repetitive. " +
                "Translate all recipe text to French EXCEPT the 'category' key which must remain exactly ONE OF THESE UPPERCASE WORDS: PATES, SANDWICH, BURGER, VIANDE, SANTE, SALADE, POULET, BOEUF, WRAP, SOUPE, FRUITS_DE_MER, ENTREE, POISSON, TREMPETTE, AUTRE. " +
                "Make sure that ingredients start with capital letters. " +
                "Make sure to estimate how many people this meal will fill under the basePortionRatio. " +
                "Set imageUrl to null — images will be generated separately. " +
                "Random seed to ensure variety across calls: " + randomSeed;

        List<RecipeDto> recipes = callOllamaList(prompt);
        generateAndAttachImages(recipes, "RECIPE_BULK_IMAGE");
        return recipes;
    }

    private RecipeDto processSingleRecipeImage(RecipeDto recipe, String feature) {
        if (recipe != null && recipe.getImageUrl() != null && recipe.getImageUrl().startsWith("http")) {
            String localFileName = fileService.storeFromUrl(recipe.getImageUrl());
            if (localFileName != null) {
                recipe.setImageUrl(baseUrl + "/files/" + localFileName);
            } else {
                recipe.setImageUrl(null);
            }
        } else if (recipe != null && recipe.getName() != null) {
            String localImageUrl = generateRecipeImage(recipe.getName(), feature);
            recipe.setImageUrl(localImageUrl);
        }
        return recipe;
    }

    public void generateAndAttachImages(List<RecipeDto> recipes) {
        generateAndAttachImages(recipes, "RECIPE_BULK_IMAGE");
    }

    public void generateAndAttachImages(List<RecipeDto> recipes, String feature) {
        for (RecipeDto recipe : recipes) {
            if (recipe.getName() != null && !recipe.getName().isBlank()) {
                String localImageUrl = generateRecipeImage(recipe.getName(), feature);
                recipe.setImageUrl(localImageUrl);
            }
        }
    }

    public void downloadAndReplaceImageUrls(List<RecipeDto> recipes) {
        for (RecipeDto recipe : recipes) {
            if (recipe.getImageUrl() != null && recipe.getImageUrl().startsWith("http")) {
                String localFileName = fileService.storeFromUrl(recipe.getImageUrl());
                if (localFileName != null) {
                    recipe.setImageUrl(baseUrl + "/files/" + localFileName);
                } else {
                    recipe.setImageUrl(null);
                }
            }
        }
    }

    // --- GEMINI IMAGE GENERATION ---
    public String generateRecipeImage(String dishName) {
        return generateRecipeImage(dishName, "RECIPE_IMAGE");
    }

    public String generateRecipeImage(String dishName, String feature) {
        long startMs = System.currentTimeMillis();
        try {
            String prompt = "Generate a photorealistic, appetizing food photography image of this finished, "
                    + "plated dish: \"" + dishName + "\". Professional lighting, shallow depth of field, "
                    + "restaurant-quality plating. Show only the finished cooked meal — no raw ingredients, "
                    + "no live animals, no text or watermarks in the image.";

            Map<String, Object> textPart = Map.of("text", prompt);
            Map<String, Object> content = new HashMap<>();
            content.put("parts", List.of(textPart));

            Map<String, Object> requestBody = new HashMap<>();
            requestBody.put("contents", List.of(content));
            requestBody.put("generationConfig", Map.of(
                    "responseModalities", List.of("TEXT", "IMAGE")
            ));

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            var entity = new HttpEntity<>(requestBody, headers);

            String urlWithKey = imagenUrl + "?key=" + apiKey;
            ResponseEntity<String> response = restTemplate.postForEntity(urlWithKey, entity, String.class);
            long durationMs = System.currentTimeMillis() - startMs;
            String body = response.getBody();
            JsonNode responseRoot = parseJsonSafely(body);
            String savedUrl = saveGeneratedImageFromResponse(body);

            if (geminiUsageService != null) {
                geminiUsageService.recordRequest(
                        feature,
                        imagenUrl,
                        dishName,
                        responseRoot,
                        response.getStatusCode().value(),
                        savedUrl != null,
                        durationMs,
                        savedUrl != null ? null : "Réponse Gemini sans image générée."
                );
            }

            return savedUrl;
        } catch (RestClientResponseException e) {
            long durationMs = System.currentTimeMillis() - startMs;
            if (geminiUsageService != null) {
                geminiUsageService.recordRequest(
                        feature,
                        imagenUrl,
                        dishName,
                        parseJsonSafely(e.getResponseBodyAsString()),
                        e.getStatusCode().value(),
                        false,
                        durationMs,
                        e.getResponseBodyAsString()
                );
            }
            System.err.println("==== GEMINI IMAGE GENERATION HTTP ERROR (dish: " + dishName + ") ====");
            e.printStackTrace();
            return null;
        } catch (Exception e) {
            long durationMs = System.currentTimeMillis() - startMs;
            if (geminiUsageService != null) {
                geminiUsageService.recordRequest(
                        feature,
                        imagenUrl,
                        dishName,
                        null,
                        null,
                        false,
                        durationMs,
                        e.getMessage()
                );
            }
            System.err.println("==== GEMINI IMAGE GENERATION ERROR (dish: " + dishName + ") ====");
            e.printStackTrace();
            return null;
        }
    }

    private JsonNode parseJsonSafely(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readTree(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private String saveGeneratedImageFromResponse(String jsonResponse) throws Exception {
        Map<String, Object> root = objectMapper.readValue(jsonResponse, Map.class);
        List<Object> candidates = (List<Object>) root.get("candidates");
        if (candidates == null || candidates.isEmpty()) {
            System.err.println("Gemini image gen: no candidates. Raw response: " + jsonResponse);
            return null;
        }

        Map<String, Object> firstCandidate = (Map<String, Object>) candidates.get(0);
        Map<String, Object> content = (Map<String, Object>) firstCandidate.get("content");
        if (content == null) {
            System.err.println("Gemini image gen: no content. Raw response: " + jsonResponse);
            return null;
        }
        List<Object> parts = (List<Object>) content.get("parts");
        if (parts == null) return null;

        for (Object p : parts) {
            Map<String, Object> part = (Map<String, Object>) p;

            Map<String, Object> inlineData = (Map<String, Object>) part.get("inlineData");
            if (inlineData == null) {
                inlineData = (Map<String, Object>) part.get("inline_data");
            }

            if (inlineData != null) {
                String base64Data = (String) inlineData.get("data");
                String mimeType = (String) inlineData.getOrDefault("mimeType", "image/png");

                byte[] imageBytes = Base64.getDecoder().decode(base64Data);
                String extension = mimeType.contains("png") ? "png" : "jpg";

                String localFileName = fileService.storeFromBytes(imageBytes, extension);
                if (localFileName != null) {
                    return baseUrl + "/files/" + localFileName;
                }
                return null;
            }
        }

        System.err.println("Gemini image gen: no inlineData part found. Raw response: " + jsonResponse);
        return null;
    }

    // --- OLLAMA TEXT & VISION CALLS ---
    private RecipeDto callOllamaSingle(String prompt, String base64Image, double temperature) {
        String finalPrompt = prompt + "\n\nIMPORTANT: Return ONLY raw valid JSON matching this structure:\n" + IMPORT_JSON_SCHEMA;
        String cleanJson = ollamaClientService.chatJson(finalPrompt, base64Image, temperature);

        try {
            return objectMapper.readValue(cleanJson, RecipeDto.class);
        } catch (Exception e) {
            System.err.println("==== OLLAMA SINGLE PARSING ERROR ====");
            System.err.println("Clean JSON: " + cleanJson);
            e.printStackTrace();
            throw new RuntimeException("Failed to map AI response to Recipe object.");
        }
    }

    private List<RecipeDto> callOllamaList(String prompt) {
        String finalPrompt = prompt + "\n\nIMPORTANT: Return ONLY raw valid JSON matching this exact structure as an ARRAY:\n" + GENERATE_JSON_ARRAY_SCHEMA;
        String cleanJson = ollamaClientService.chatJson(finalPrompt, null, 0.8);

        try {
            return Arrays.asList(objectMapper.readValue(cleanJson, RecipeDto[].class));
        } catch (Exception e) {
            System.err.println("==== OLLAMA BULK PARSING ERROR ====");
            System.err.println("Clean JSON: " + cleanJson);
            e.printStackTrace();
            throw new RuntimeException("Failed to map AI response to Recipe List.");
        }
    }

}