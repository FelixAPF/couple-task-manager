package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.dto.blindbox.BlindBoxImportDto;
import com.couple.taskmanager.service.BlindBoxImportService;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/admin/blind-boxes/import")
@PreAuthorize("hasRole('ADMIN')")
@RequiredArgsConstructor
public class BlindBoxImportAdminController {
    private final BlindBoxImportService service;

    @PostMapping("/batch")
    public BlindBoxImportDto.Result createBatch(@RequestBody BlindBoxImportDto.Request request) {
        return service.createBatch(request);
    }

    @GetMapping("/history/{collectionId}")
    public List<BlindBoxImportDto.History> history(@PathVariable Long collectionId) {
        return service.history(collectionId);
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, String>> invalidImport(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Map.of("message", exception.getReason()));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<Map<String, String>> invalidFormat() {
        return ResponseEntity.badRequest().body(Map.of("message", "Le format de la demande d’import est invalide."));
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, String>> updateConflict() {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("message",
                "La collection ou ses raretés ont été modifiées. Actualisez la page avant de réessayer."));
    }
}
