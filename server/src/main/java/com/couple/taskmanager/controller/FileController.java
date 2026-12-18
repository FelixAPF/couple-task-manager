package com.couple.taskmanager.controller;

import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.service.IFileService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.MediaTypeFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Set;

@RestController
@RequestMapping("/files")
public class FileController {
    private static final Set<String> INLINE_IMAGE_TYPES = Set.of(
            "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif");
    private final IFileService storageService;
    private final CTMUserRepository users;

    @Value("${app.base-url}")
    private String baseUrl;

    public FileController(IFileService storageService, CTMUserRepository users) {
        this.storageService = storageService;
        this.users = users;
    }

    @GetMapping("/{filename}")
    public ResponseEntity<Resource> serveFile(@PathVariable String filename,
                                               @RequestParam(value = "w", required = false) Integer width) {
        return imageResponse(storageService.loadImage(filename, width, false));
    }

    @GetMapping("/catalog/{filename}")
    public ResponseEntity<Resource> serveCatalogFile(@PathVariable String filename,
                                                      @RequestParam(value = "w", required = false) Integer width) {
        return imageResponse(storageService.loadImage(filename, width, true));
    }

    private ResponseEntity<Resource> imageResponse(Resource file) {
        MediaType mediaType = MediaTypeFactory.getMediaType(file).orElse(MediaType.APPLICATION_OCTET_STREAM);
        boolean inline = INLINE_IMAGE_TYPES.contains(mediaType.toString());
        ContentDisposition disposition = (inline ? ContentDisposition.inline() : ContentDisposition.attachment())
                .filename(file.getFilename(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .contentType(inline ? mediaType : MediaType.APPLICATION_OCTET_STREAM)
                .cacheControl(CacheControl.noStore().cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; sandbox")
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .body(file);
    }

    @PostMapping
    public Map<String, String> handleFileUpload(@RequestParam("file") MultipartFile file) {
        String filename = storageService.store(file);
        return uploadResponse(filename, "/files/");
    }

    @PostMapping("/catalog")
    @PreAuthorize("hasRole('ADMIN')")
    public Map<String, String> handleCatalogImageUpload(@RequestParam("file") MultipartFile file) {
        String filename = storageService.storeCatalogImage(file);
        return uploadResponse(filename, "/files/catalog/");
    }

    @PostMapping("/household/{memberId}/image")
    public Map<String, String> handleHouseholdImageUpload(
            @RequestParam("file") MultipartFile file, @PathVariable Long memberId,
            @AuthenticationPrincipal CTMUser principal) {
        if (principal == null || principal.getHousehold() == null) {
            throw new StorageFileNotFoundException("Household member not found.");
        }
        Long householdId = principal.getHousehold().getId();
        users.findByIdAndHouseholdId(memberId, householdId)
                .orElseThrow(() -> new StorageFileNotFoundException("Household member not found."));
        String filename = storageService.store(file);
        Map<String, String> response = uploadResponse(filename, "/files/");
        if (users.updateHouseholdMemberImage(memberId, householdId, response.get("url")) == 0) {
            throw new StorageFileNotFoundException("Household member not found.");
        }
        return response;
    }

    private Map<String, String> uploadResponse(String filename, String path) {
        return Map.of("fileName", filename, "url", baseUrl + path + filename, "message", "Upload successful");
    }

    @ExceptionHandler(StorageFileNotFoundException.class)
    public ResponseEntity<?> handleStorageFileNotFound() {
        return ResponseEntity.notFound().cacheControl(CacheControl.noStore()).build();
    }
}
