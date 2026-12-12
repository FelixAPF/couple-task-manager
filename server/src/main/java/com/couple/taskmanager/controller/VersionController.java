package com.couple.taskmanager.controller;

import com.couple.taskmanager.service.VersionService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/version")
public class VersionController {
    @Autowired
    VersionService service;

    @GetMapping()
    public String getVersionNumber() {
        return service.get();
    }
}
