package com.couple.taskmanager.service;

import com.couple.taskmanager.model.ReleaseNote;
import com.couple.taskmanager.model.dto.ReleaseNotesDto;
import com.couple.taskmanager.repository.ReleaseNoteRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ReleaseNotesServiceTest {

    @Mock
    private ReleaseNoteRepository repository;

    @InjectMocks
    private ReleaseNotesService service;

    @Test
    void publishesValidReleaseNoteAndTrimsHighlights() {
        when(repository.findById(ReleaseNote.SINGLETON_ID)).thenReturn(Optional.empty());
        when(repository.save(any(ReleaseNote.class))).thenAnswer(inv -> inv.getArgument(0));

        ReleaseNotesDto dto = ReleaseNotesDto.builder()
                .version(" 3.65 ")
                .date("2026-12-24")
                .title(" Nouveautés ")
                .summary(" Résumé rapide ")
                .imageUrl("data:image/jpeg;base64,/9j/4AAQSkZJRg==")
                .ctaLabel("Ouvrir")
                .ctaRoute("/pokedex")
                .highlights(List.of(" Premier point ", " ", "Deuxième point"))
                .build();

        ReleaseNotesDto saved = service.publish(dto);

        assertEquals("3.65", saved.getVersion());
        assertEquals("2026-12-24", saved.getDate());
        assertEquals("Nouveautés", saved.getTitle());
        assertEquals("/pokedex", saved.getCtaRoute());
        assertEquals(List.of("Premier point", "Deuxième point"), saved.getHighlights());
    }

    @Test
    void rejectsUnsafeImageUrlAndExternalRoute() {
        ReleaseNotesDto badImage = ReleaseNotesDto.builder()
                .version("3.65")
                .title("Test")
                .imageUrl("javascript:alert(1)")
                .build();
        assertThrows(IllegalArgumentException.class, () -> service.publish(badImage));

        ReleaseNotesDto badRoute = ReleaseNotesDto.builder()
                .version("3.65")
                .title("Test")
                .ctaRoute("https://evil.example")
                .build();
        assertThrows(IllegalArgumentException.class, () -> service.publish(badRoute));
    }

    @Test
    void clearsSingletonReleaseNote() {
        service.clear();
        verify(repository).deleteById(ReleaseNote.SINGLETON_ID);
        when(repository.findById(ReleaseNote.SINGLETON_ID)).thenReturn(Optional.empty());
        assertTrue(service.getLatest().isEmpty());
    }
}
