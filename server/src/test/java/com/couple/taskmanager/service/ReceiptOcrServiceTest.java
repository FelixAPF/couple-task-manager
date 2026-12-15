package com.couple.taskmanager.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ReceiptOcrServiceTest {

    @Test
    void parseOcrJson_extractsStructuredTextEvenWithLeadingNoise() throws Exception {
        ReceiptOcrService service = new ReceiptOcrService();
        String noisyOutput = """
                [WARN] OpenCV fallback info
                {"success": true, "lineCount": 4, "avgConfidence": 0.981, "elapsedMs": 820, "reconstructedText": "L001: Costco\\nL002: OEUFS ==> RIGHT_COL: 7.99\\nL003: SOUS-TOTAL ==> RIGHT_COL: 7.99\\nL004: TOTAL ==> RIGHT_COL: 7.99"}
                """;

        ReceiptOcrService.OcrExtractionResult result = service.parseOcrJson(noisyOutput);
        assertNotNull(result);
        assertTrue(result.hasUsableText());
        assertEquals(4, result.lineCount());
        assertEquals(0.981, result.avgConfidence(), 0.0001);
        assertTrue(result.reconstructedText().contains("RIGHT_COL: 7.99"));
    }

    @Test
    void parseOcrJson_returnsNullOnFailedPayload() throws Exception {
        ReceiptOcrService service = new ReceiptOcrService();
        assertNull(service.parseOcrJson("{\"success\": false, \"error\": \"decode error\"}"));
    }
}
