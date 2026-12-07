package com.couple.taskmanager.service;

import com.couple.taskmanager.model.dto.RecipeDto;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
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

    @Autowired
    private IFileService fileService;

    @Autowired
    private OllamaClientService ollamaClientService;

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

        return processSingleRecipeImage(callOllamaSingle(promptText, base64Image, 0.2));
    }

    public RecipeDto parseRecipeFromUrl(String urlString) {
        try {
            String pageText = fetchPageTextWithImages(urlString);

            if (pageText == null || pageText.isEmpty()) {
                throw new RuntimeException("Could not scrape recipe content from URL (site may block scraping or require JavaScript).");
            }

            // Cap at 10,000 chars so the prompt fits comfortably inside 6GB VRAM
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
            return processSingleRecipeImage(callOllamaSingle(prompt, null, 0.2));
        } catch (Exception e) {
            throw new RuntimeException("Smart Import Failed: " + e.getMessage());
        }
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
        generateAndAttachImages(recipes);
        return recipes;
    }

    private RecipeDto processSingleRecipeImage(RecipeDto recipe) {
        if (recipe != null && recipe.getImageUrl() != null && recipe.getImageUrl().startsWith("http")) {
            String localFileName = fileService.storeFromUrl(recipe.getImageUrl());
            if (localFileName != null) {
                recipe.setImageUrl(baseUrl + "/files/" + localFileName);
            } else {
                recipe.setImageUrl(null);
            }
        } else if (recipe != null && recipe.getName() != null) {
            String localImageUrl = generateRecipeImage(recipe.getName());
            recipe.setImageUrl(localImageUrl);
        }
        return recipe;
    }

    public void generateAndAttachImages(List<RecipeDto> recipes) {
        for (RecipeDto recipe : recipes) {
            if (recipe.getName() != null && !recipe.getName().isBlank()) {
                String localImageUrl = generateRecipeImage(recipe.getName());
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

    // --- GEMINI IMAGE GENERATION (Unchanged) ---
    public String generateRecipeImage(String dishName) {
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

            return saveGeneratedImageFromResponse(response.getBody());
        } catch (Exception e) {
            System.err.println("==== GEMINI IMAGE GENERATION ERROR (dish: " + dishName + ") ====");
            e.printStackTrace();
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

    private String fetchPageTextWithImages(String url) {
        try {
            Document doc = Jsoup.connect(url)
                    .userAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/91.0")
                    .timeout(5000)
                    .get();

            StringBuilder sb = new StringBuilder();
            sb.append(doc.body().text()).append("\n\nIMAGES FOUND ON PAGE:\n");
            doc.select("img").forEach(img -> {
                String src = img.absUrl("src");
                if (!src.isEmpty()) sb.append(src).append("\n");
            });
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }
}