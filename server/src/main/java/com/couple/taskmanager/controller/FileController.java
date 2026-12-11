package com.couple.taskmanager.controller;

import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.service.HouseholdService;
import com.couple.taskmanager.service.IFileService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.MediaTypeFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.MvcUriComponentsBuilder;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.TimeUnit;

@RestController
@RequestMapping("/files")
public class FileController {
    private final IFileService storageService;

    @Value("${app.base-url}")
    private String baseUrl;

    @Autowired
    HouseholdService householdService;

    @Autowired
    public FileController(IFileService storageService) {
        this.storageService = storageService;
    }

    @GetMapping
    public String listUploadedFiles(Model model) throws IOException {
        model.addAttribute("files", storageService.loadAll().map(
                        path -> MvcUriComponentsBuilder.fromMethodName(FileController.class,
                                "serveFile", path.getFileName().toString(), (Integer) null).build().toUri().toString())
                .toList());

        return "uploadForm";
    }

    @GetMapping("/{filename:.+}")
    @ResponseBody
    public ResponseEntity<Resource> serveFile(
            @PathVariable String filename,
            @RequestParam(value = "w", required = false) Integer width) {

        Resource file = (width != null && width > 0)
                ? storageService.loadAsThumbnailResource(filename, width)
                : storageService.loadAsResource(filename);

        if (file == null) {
            return ResponseEntity.notFound().build();
        }

        MediaType mediaType = MediaTypeFactory.getMediaType(file)
                .orElse(MediaType.APPLICATION_OCTET_STREAM);

        return ResponseEntity.ok()
                .contentType(mediaType)
                .cacheControl(CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable())
                .header(HttpHeaders.PRAGMA, "")
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + file.getFilename() + "\"")
                .body(file);
    }

    @PostMapping
    public ResponseEntity<?> handleFileUpload(@RequestParam("file") MultipartFile file) {
        String fileName = storageService.store(file);
        String fileUrl = baseUrl + "/files/" + fileName;

        return ResponseEntity.ok().body(Map.of(
                "fileName", fileName,
                "url", fileUrl,
                "message", "Upload successful"
        ));
    }

    @PostMapping("/household/{memberId}/image")
    public ResponseEntity<?> handleHouseholdImageUpload(
            @RequestParam("file") MultipartFile file,
            @PathVariable("memberId") Long memberId) {
        String fileName = storageService.store(file);
        String imageUrl = baseUrl + "/files/" + fileName;
        householdService.setHouseholdMemberImage(memberId, imageUrl);

        return ResponseEntity.ok().body(Map.of(
                "message", "Upload successful",
                "url", imageUrl
        ));
    }

    @ExceptionHandler(StorageFileNotFoundException.class)
    public ResponseEntity<?> handleStorageFileNotFound(StorageFileNotFoundException exc) {
        return ResponseEntity.notFound().build();
    }
}
