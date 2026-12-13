package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.SpotifyConnection;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface SpotifyConnectionRepository extends JpaRepository<SpotifyConnection, Long> {
    Optional<SpotifyConnection> findByUserId(Long userId);
    void deleteByUserId(Long userId);
}
