package com.couple.taskmanager.controller;

import com.couple.taskmanager.service.VersionService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/version")
public class VersionController {
    private final VersionService service;
    private final String revision;

    public VersionController(VersionService service, @Value("${app.backend-revision:local}") String revision) {
        this.service = service;
        this.revision = revision;
    }

    @GetMapping("/revision")
    public ResponseEntity<String> getBackendRevision() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(revision);
    }

    @GetMapping()
    public String getVersionNumber() {
        return service.get();
    }
}
