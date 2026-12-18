package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Receipt;
import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import com.couple.taskmanager.repository.ReceiptRepository;
import com.couple.taskmanager.service.OllamaClientService;
import com.couple.taskmanager.service.ReceiptParserService;
import com.couple.taskmanager.service.ReceiptDraftService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/receipts")
public class ReceiptController {

    @Autowired
    private ReceiptRepository receiptRepository;

    @Autowired
    private ReceiptParserService receiptParserService;

    @Autowired
    private ReceiptDraftService drafts;

    @GetMapping("/ai-health")
    public ResponseEntity<OllamaClientService.OllamaHealthStatus> getAiHealth() {
        return ResponseEntity.ok(receiptParserService.getAiHealth());
    }

    @PostMapping(value = "/analyze-async", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> startAnalyzeAsync(
            @RequestParam("file") MultipartFile file,
            @AuthenticationPrincipal UserDetails userDetails) {
        try {
            CTMUser user = (CTMUser) userDetails;
            String jobId = receiptParserService.startAsyncAnalysis(file, user.getHousehold());
            return ResponseEntity.accepted().body(Map.of("jobId", jobId));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("message", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of(
                    "message", e.getMessage() != null ? e.getMessage() : "Erreur lors du démarrage de l'analyse."
            ));
        }
    }

    @GetMapping("/analyze-status/{jobId}")
    public ResponseEntity<ReceiptParserService.ReceiptAnalysisJobView> getAnalyzeStatus(
            @PathVariable String jobId,
            @AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(receiptParserService.getJobStatus(jobId, user.getHousehold().getId()));
    }

    @PostMapping(value = "/analyze", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> analyzeReceipt(@RequestParam("file") MultipartFile file) {
        try {
            ParsedReceiptDto parsedData = receiptParserService.parseReceiptImage(file);
            return ResponseEntity.ok(parsedData);
        } catch (OllamaClientService.OllamaException e) {
            HttpStatus status = switch (e.getCode()) {
                case "OLLAMA_UNREACHABLE" -> HttpStatus.SERVICE_UNAVAILABLE;
                case "OLLAMA_TIMEOUT" -> HttpStatus.GATEWAY_TIMEOUT;
                default -> HttpStatus.BAD_GATEWAY;
            };
            return ResponseEntity.status(status).body(Map.of(
                    "code", e.getCode(),
                    "message", e.getMessage()
            ));
        } catch (Exception e) {
            if (e.getMessage() != null && e.getMessage().contains("429")) {
                return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                        .body(Map.of("message", "Quota AI dépassé. Veuillez patienter."));
            }
            e.printStackTrace();
            return ResponseEntity.internalServerError().body(Map.of(
                    "message", e.getMessage() != null ? e.getMessage() : "Impossible d'analyser le reçu."
            ));
        }
    }

    @PostMapping
    public ResponseEntity<Receipt> saveReceipt(@RequestBody Receipt receipt, @AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(drafts.saveLegacy(null, receipt, user));
    }

    @PutMapping("/{id}")
    public ResponseEntity<Receipt> updateReceipt(@PathVariable Long id, @RequestBody Receipt receipt, @AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(drafts.saveLegacy(id, receipt, user));
    }

    @PutMapping("/{id}/confirm")
    public Receipt confirm(@PathVariable Long id, @RequestBody Receipt receipt,
                           @AuthenticationPrincipal CTMUser user) {
        receipt.setStatus("COMPLETED");
        return drafts.save(id, receipt, user);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteDraft(@PathVariable Long id, @AuthenticationPrincipal CTMUser user) {
        drafts.delete(id, user);
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<List<Receipt>> getMyReceipts(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        Long myHouseholdId = user.getHousehold().getId();

        return ResponseEntity.ok(receiptRepository.findByHouseholdId(myHouseholdId));
    }
}
