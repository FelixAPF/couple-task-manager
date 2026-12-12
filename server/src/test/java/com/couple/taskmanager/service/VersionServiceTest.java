package com.couple.taskmanager.service;

import com.couple.taskmanager.repository.VersionRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class VersionServiceTest {

    @Mock
    private VersionRepository repository;

    @Test
    void returnsTrimmedBuildVersionWhenConfigured() {
        VersionService service = new VersionService(repository, " 3.16\n");

        assertEquals("3.16", service.get());
        verify(repository, never()).findLatestVersionNumber();
    }

    @Test
    void fallsBackToRepositoryWhenBuildVersionBlank() {
        when(repository.findLatestVersionNumber()).thenReturn("3.15");
        VersionService service = new VersionService(repository, "   ");

        assertEquals("3.15", service.get());
    }
}
