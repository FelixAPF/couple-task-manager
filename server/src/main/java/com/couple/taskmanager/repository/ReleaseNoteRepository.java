package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.ReleaseNote;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReleaseNoteRepository extends JpaRepository<ReleaseNote, Long> {
}
