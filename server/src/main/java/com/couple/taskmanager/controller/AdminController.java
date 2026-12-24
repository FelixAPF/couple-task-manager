package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.dto.AdminMetricDto;
import com.couple.taskmanager.model.dto.ReleaseNotesDto;
import com.couple.taskmanager.model.dto.admin.*;
import com.couple.taskmanager.service.AdminService;
import com.couple.taskmanager.service.BlindBoxService;
import com.couple.taskmanager.service.GeminiUsageService;
import com.couple.taskmanager.service.ReleaseNotesService;
import com.couple.taskmanager.service.ServerLogBufferService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/admin")
@PreAuthorize("hasRole('ADMIN')")
public class AdminController {

    private final AdminService adminService;
    private final BlindBoxService blindBoxService;
    private final GeminiUsageService geminiUsageService;
    private final ServerLogBufferService serverLogBufferService;
    private final ReleaseNotesService releaseNotesService;

    public AdminController(
            AdminService adminService,
            BlindBoxService blindBoxService,
            GeminiUsageService geminiUsageService,
            ServerLogBufferService serverLogBufferService,
            ReleaseNotesService releaseNotesService) {
        this.adminService = adminService;
        this.blindBoxService = blindBoxService;
        this.geminiUsageService = geminiUsageService;
        this.serverLogBufferService = serverLogBufferService;
        this.releaseNotesService = releaseNotesService;
    }

    @GetMapping("/release-notes")
    public ResponseEntity<ReleaseNotesDto> getReleaseNotes() {
        return releaseNotesService.getLatest()
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @PutMapping("/release-notes")
    public ResponseEntity<ReleaseNotesDto> publishReleaseNotes(@RequestBody ReleaseNotesDto request) {
        return ResponseEntity.ok(releaseNotesService.publish(request));
    }

    @DeleteMapping("/release-notes")
    public ResponseEntity<AdminActionResultDto> clearReleaseNotes() {
        releaseNotesService.clear();
        return ResponseEntity.ok(new AdminActionResultDto("Release notes cleared", 1));
    }

    @GetMapping("/logs")
    public ResponseEntity<List<AdminServerLogEntryDto>> getServerLogs(
            @RequestParam(required = false) String level,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "300") int limit) {
        return ResponseEntity.ok(serverLogBufferService.getLogs(level, search, limit));
    }

    @DeleteMapping("/logs")
    public ResponseEntity<AdminActionResultDto> clearServerLogs() {
        int cleared = serverLogBufferService.clear();
        return ResponseEntity.ok(new AdminActionResultDto("Server logs cleared", cleared));
    }

    @GetMapping("/gemini-usage")
    public ResponseEntity<AdminGeminiMonitorDto> getGeminiUsage() {
        return ResponseEntity.ok(geminiUsageService.getMonitorSummary());
    }

    @GetMapping("/metrics")
    public ResponseEntity<List<AdminMetricDto>> getMetrics() {
        return ResponseEntity.ok(adminService.getHouseholdMetrics());
    }

    @GetMapping("/overview")
    public ResponseEntity<AdminOverviewDto> getOverview() {
        return ResponseEntity.ok(adminService.getOverview());
    }

    @GetMapping("/households")
    public ResponseEntity<List<AdminHouseholdDto>> getHouseholds() {
        return ResponseEntity.ok(adminService.getHouseholds());
    }

    @PatchMapping("/households/{id}/modules")
    public ResponseEntity<AdminHouseholdDto> updateHouseholdModules(
            @PathVariable Long id,
            @RequestBody AdminHouseholdModulesRequest request) {
        return ResponseEntity.ok(adminService.updateHouseholdModules(id, request));
    }

    @PostMapping("/households/{id}/regenerate-join-key")
    public ResponseEntity<AdminHouseholdDto> regenerateHouseholdJoinKey(@PathVariable Long id) {
        return ResponseEntity.ok(adminService.regenerateHouseholdJoinKey(id));
    }

    @GetMapping("/users")
    public ResponseEntity<List<AdminUserDto>> getUsers() {
        return ResponseEntity.ok(adminService.getUsers());
    }

    @PatchMapping("/users/{id}/role")
    public ResponseEntity<AdminUserDto> updateUserRole(
            @PathVariable Long id,
            @RequestBody AdminRoleUpdateRequest request,
            @AuthenticationPrincipal CTMUser actor) {
        return ResponseEntity.ok(adminService.updateUserRole(id, request.getRole(), actor));
    }

    @PostMapping("/users/{id}/reward-points")
    public ResponseEntity<AdminUserDto> adjustRewardPoints(
            @PathVariable Long id,
            @RequestBody AdminRewardPointsRequest request) {
        return ResponseEntity.ok(adminService.adjustUserRewardPoints(id, request.getDelta()));
    }

    @DeleteMapping("/users/{id}/sessions")
    public ResponseEntity<AdminActionResultDto> revokeUserSessions(@PathVariable Long id) {
        return ResponseEntity.ok(adminService.revokeUserSessions(id));
    }

    @DeleteMapping("/users/{id}")
    public ResponseEntity<AdminActionResultDto> deleteUser(
            @PathVariable Long id,
            @AuthenticationPrincipal CTMUser actor) {
        return ResponseEntity.ok(adminService.deleteUser(id, actor));
    }

    @PostMapping("/notifications/broadcast")
    public ResponseEntity<AdminActionResultDto> sendBroadcast(@RequestBody AdminBroadcastRequest request) {
        return ResponseEntity.ok(adminService.sendBroadcastNotification(request));
    }

    @PostMapping("/maintenance/cleanup-tokens")
    public ResponseEntity<AdminActionResultDto> cleanupExpiredTokens() {
        return ResponseEntity.ok(adminService.cleanupExpiredTokens());
    }

    @PutMapping("/settings/partner-inspection")
    public ResponseEntity<Void> togglePartnerInspection(@RequestParam boolean enabled) {
        blindBoxService.setPartnerInspectionAllowed(enabled);
        return ResponseEntity.ok().build();
    }
}
