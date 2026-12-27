package com.couple.taskmanager.controller;

import com.couple.taskmanager.service.AnimeImportCatalogService;
import com.couple.taskmanager.service.AnimeImportCatalogService.Catalog;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/admin/blind-boxes/import/catalog")
@PreAuthorize("hasRole('ADMIN')")
public class AnimeImportCatalogController {
    private final AnimeImportCatalogService catalogService;

    public AnimeImportCatalogController(AnimeImportCatalogService catalogService) {
        this.catalogService = catalogService;
    }

    @GetMapping("/{series}")
    public Catalog getCatalog(@PathVariable("series") String series) {
        return catalogService.getCatalog(series);
    }
}
