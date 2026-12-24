package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.dto.ReleaseNotesDto;
import com.couple.taskmanager.service.ReleaseNotesService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/release-notes")
public class ReleaseNotesController {

    private final ReleaseNotesService releaseNotesService;

    public ReleaseNotesController(ReleaseNotesService releaseNotesService) {
        this.releaseNotesService = releaseNotesService;
    }

    @GetMapping("/latest")
    public ResponseEntity<ReleaseNotesDto> getLatest() {
        return releaseNotesService.getLatest()
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }
}
