package com.couple.taskmanager.service;

import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.Base64;

@Service
public class ReceiptParserService {

    @Autowired
    private OllamaClientService ollamaClientService;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_COMMENTS, true)
            .configure(com.fasterxml.jackson.core.JsonParser.Feature.ALLOW_UNQUOTED_CONTROL_CHARS, true);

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

    public ParsedReceiptDto parseReceiptImage(MultipartFile file) throws IOException {
        String base64Image = Base64.getEncoder().encodeToString(file.getBytes());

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

        try {
            return objectMapper.readValue(cleanJson, ParsedReceiptDto.class);
        } catch (Exception e) {
            System.err.println("==== OLLAMA RECEIPT PARSING ERROR ====");
            System.err.println("Clean JSON: " + cleanJson);
            e.printStackTrace();
            throw new RuntimeException("Failed to map AI response to Receipt Items.");
        }
    }
}