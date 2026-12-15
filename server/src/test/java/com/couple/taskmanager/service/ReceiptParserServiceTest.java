package com.couple.taskmanager.service;

import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ReceiptParserServiceTest {

    @Mock
    private OllamaClientService ollamaClientService;

    @Mock
    private ReceiptOcrService receiptOcrService;

    @InjectMocks
    private ReceiptParserService service;

    @Test
    void parseJsonTolerantly_parsesCommaDecimalsAndRecoversTruncatedArray() {
        String truncatedJson = """
                {
                  "storeName": "IGA Extra",
                  "totalReceiptTaxes": "1,45",
                  "items": [
                    {"name": "Lait 2%", "price": "5,29", "taxable": false},
                    {"name": "Bananes", "price": 2.40, "taxable": "false"},
                    {"name": "Article coupe
                """;

        ParsedReceiptDto dto = service.parseJsonTolerantly(truncatedJson);
        assertEquals("IGA Extra", dto.getStoreName());
        assertEquals(1.45, dto.getTotalReceiptTaxes());
        assertEquals(2, dto.getItems().size());
        assertEquals("Lait 2%", dto.getItems().get(0).getName());
        assertEquals(5.29, dto.getItems().get(0).getPrice());
        assertEquals("Bananes", dto.getItems().get(1).getName());
        assertFalse(dto.getItems().get(1).getTaxable());
    }

    @Test
    void parseReceiptBytes_propagatesOllamaUnreachableError() {
        when(ollamaClientService.chatJson(anyString(), anyString(), anyDouble()))
                .thenThrow(new OllamaClientService.OllamaException(
                        "OLLAMA_UNREACHABLE",
                        "Impossible de joindre votre serveur Ollama (http://ollama:11434/api/chat)."
                ));

        OllamaClientService.OllamaException ex = assertThrows(
                OllamaClientService.OllamaException.class,
                () -> service.parseReceiptBytes(new byte[]{1, 2, 3})
        );
        assertEquals("OLLAMA_UNREACHABLE", ex.getCode());
    }

    @Test
    void parseReceiptBytes_runsVerificationPassWhenItemsMissingVsSubtotalAndCount() {
        String firstPassJson = """
                {
                  "storeName": "Costco",
                  "subtotalBeforeTaxes": 30.00,
                  "totalReceiptTaxes": 0.0,
                  "receiptReportedItemCount": 3,
                  "items": [
                    {"name": "Item 1", "price": 10.00, "taxable": false},
                    {"name": "Item 2", "price": 10.00, "taxable": false}
                  ]
                }
                """;
        String secondPassJson = """
                {
                  "storeName": "Costco",
                  "subtotalBeforeTaxes": 30.00,
                  "totalReceiptTaxes": 0.0,
                  "receiptReportedItemCount": 3,
                  "items": [
                    {"name": "Item 1", "price": 10.00, "taxable": false},
                    {"name": "Item 2", "price": 10.00, "taxable": false},
                    {"name": "Item 3 Missing", "price": 10.00, "taxable": false}
                  ]
                }
                """;

        when(ollamaClientService.chatJson(anyString(), anyString(), anyDouble()))
                .thenReturn(firstPassJson, secondPassJson);

        ParsedReceiptDto result = service.parseReceiptBytes(new byte[]{1, 2, 3});
        assertEquals(3, result.getItems().size());
        assertEquals("Item 3 Missing", result.getItems().get(2).getName());
    }

    @Test
    void parseReceiptBytes_usesOcrTextOnlyPipelineWhenOcrSucceeds() {
        when(receiptOcrService.isEnabled()).thenReturn(true);
        when(receiptOcrService.extractStructuredLines(any())).thenReturn(
                new ReceiptOcrService.OcrExtractionResult(
                        "L001: Super C\nL002: KADOYA HUILE ==> RIGHT_COL: 6.99\nL003: (2)YOP | FP\nL004: 2 @ $0.88 ==> RIGHT_COL: 1.76\nL005: SOUS-TOTAL ==> RIGHT_COL: 8.75",
                        5,
                        0.985,
                        420
                )
        );
        when(ollamaClientService.chatJson(anyString(), isNull(), anyDouble())).thenReturn("""
                {
                  "storeName": "Super C",
                  "subtotalBeforeTaxes": 8.75,
                  "totalReceiptTaxes": 0.27,
                  "receiptReportedItemCount": 3,
                  "items": [
                    {"lineNumber": 1, "name": "KADOYA HUILE", "price": 6.99, "taxable": false},
                    {"lineNumber": 2, "name": "(2)YOP", "price": 1.76, "taxable": true}
                  ]
                }
                """);

        ParsedReceiptDto result = service.parseReceiptBytes(new byte[]{1, 2, 3});
        assertEquals("Super C", result.getStoreName());
        assertEquals(2, result.getItems().size());
        assertTrue(result.getItems().get(1).getTaxable());
        // Subtotal 8.75 matches items sum (6.99 + 1.76), so no extra verification call should fire even when reported qty is 3
        verify(ollamaClientService).chatJson(anyString(), isNull(), anyDouble());
    }
}
