package com.couple.taskmanager.controller;

import com.couple.taskmanager.service.PublicHttpFetchService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.concurrent.Semaphore;

@RestController
@RequestMapping("/admin/blind-boxes/import")
@PreAuthorize("hasRole('ADMIN')")
@RequiredArgsConstructor
public class ImportPortraitController {
    private final PublicHttpFetchService fetcher;
    private final Semaphore previews = new Semaphore(8);

    public record Portrait(String url) {}

    // No storage writes while browsing. Only the approved crop goes through /files/catalog.
    @PostMapping("/portrait")
    public ResponseEntity<byte[]> portrait(@RequestBody Portrait request) {
        if (request.url() == null || !request.url().startsWith("https://") || request.url().length() > 2048) {
            return ResponseEntity.badRequest().build();
        }
        if (!previews.tryAcquire()) return ResponseEntity.status(429).build();
        try {
            // Existing fetcher pins public DNS, checks redirects, content signatures and size.
            var result = fetcher.fetchImage(request.url());
            return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                    .header("X-Content-Type-Options", "nosniff")
                    .contentType(MediaType.parseMediaType(result.contentType()))
                    .body(result.body());
        } catch (IOException | IllegalArgumentException e) {
            return ResponseEntity.unprocessableEntity().build();
        } finally {
            previews.release();
        }
    }
}
