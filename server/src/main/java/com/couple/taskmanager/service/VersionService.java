package com.couple.taskmanager.service;

import com.couple.taskmanager.model.Version;
import com.couple.taskmanager.repository.VersionRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.PropertySource;
import org.springframework.stereotype.Service;

@Service
@PropertySource(value = "classpath:version.properties", ignoreResourceNotFound = true)
public class VersionService {
    private final VersionRepository repository;
    private final String buildVersion;

    @Autowired
    public VersionService(
            VersionRepository repository,
            @Value("${app.version:}") String buildVersion) {
        this.repository = repository;
        this.buildVersion = buildVersion;
    }

    /** Returns the build-embedded version when configured, falling back to the latest stored version. */
    public String get() {
        if (buildVersion != null && !buildVersion.isBlank()) {
            return buildVersion.trim();
        }
        return repository.findLatestVersionNumber();
    }

    public void create(String versionNumber) {
        Version version = new Version();
        version.setVersionNumber(versionNumber);
        repository.save(version);
    }
}
