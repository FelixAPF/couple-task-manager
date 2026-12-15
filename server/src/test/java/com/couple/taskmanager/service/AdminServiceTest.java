package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.UserRole;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.admin.*;
import com.couple.taskmanager.repository.*;
import com.couple.taskmanager.repository.blindbox.UserCollectionItemRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class AdminServiceTest {

    @Mock private HouseholdRepository householdRepository;
    @Mock private CTMUserRepository userRepository;
    @Mock private RecipeRepository recipeRepository;
    @Mock private TaskRepository taskRepository;
    @Mock private MealRepository mealRepository;
    @Mock private ShoppingItemRepository shoppingItemRepository;
    @Mock private LetterRepository letterRepository;
    @Mock private ReceiptRepository receiptRepository;
    @Mock private UserCollectionItemRepository userCollectionItemRepository;
    @Mock private RefreshTokenRepository refreshTokenRepository;
    @Mock private DeviceTokenRepository deviceTokenRepository;
    @Mock private VersionService versionService;
    @Mock private BlindBoxService blindBoxService;
    @Mock private FirebaseMessagingService firebaseMessagingService;
    @Mock private CTMUserService ctmUserService;

    private AdminService adminService;
    private CTMUser adminUser;
    private CTMUser regularUser;
    private Household household;

    @BeforeEach
    void setup() {
        adminService = new AdminService(
                householdRepository,
                userRepository,
                recipeRepository,
                taskRepository,
                mealRepository,
                shoppingItemRepository,
                letterRepository,
                receiptRepository,
                userCollectionItemRepository,
                refreshTokenRepository,
                deviceTokenRepository,
                versionService,
                blindBoxService,
                firebaseMessagingService,
                ctmUserService,
                "gemini-test-key"
        );

        household = new Household();
        household.setId(1L);
        household.setName("Foyer Test");
        household.setHouseholdJoinKey("old-key");

        adminUser = new CTMUser();
        adminUser.setId(10L);
        adminUser.setName("Felix");
        adminUser.setEmail("felix@example.com");
        adminUser.setRole(UserRole.ADMIN);
        adminUser.setHousehold(household);
        adminUser.setRewardPoints(120);

        regularUser = new CTMUser();
        regularUser.setId(20L);
        regularUser.setName("Partner");
        regularUser.setEmail("partner@example.com");
        regularUser.setRole(UserRole.USER);
        regularUser.setHousehold(household);
        regularUser.setRewardPoints(15);

        household.setUsers(List.of(adminUser, regularUser));
    }

    @Test
    void ctmUserAuthoritiesIncludeRolePrefixForHasRoleChecks() {
        assertTrue(adminUser.getAuthorities().stream().anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority())));
        assertTrue(regularUser.getAuthorities().stream().anyMatch(a -> "ROLE_USER".equals(a.getAuthority())));
    }

    @Test
    void blocksSelfDemotionButAllowsUpdatingOtherUserRole() {
        assertThrows(IllegalArgumentException.class,
                () -> adminService.updateUserRole(10L, UserRole.USER, adminUser));

        when(userRepository.findById(20L)).thenReturn(Optional.of(regularUser));
        when(userRepository.save(any(CTMUser.class))).thenAnswer(inv -> inv.getArgument(0));

        AdminUserDto updated = adminService.updateUserRole(20L, UserRole.ADMIN, adminUser);
        assertEquals("ADMIN", updated.getRole());
    }

    @Test
    void adjustsRewardPointsWithoutGoingBelowZero() {
        when(userRepository.findById(20L)).thenReturn(Optional.of(regularUser));
        when(userRepository.save(any(CTMUser.class))).thenAnswer(inv -> inv.getArgument(0));

        AdminUserDto adjusted = adminService.adjustUserRewardPoints(20L, -50);
        assertEquals(0, adjusted.getRewardPoints());
    }

    @Test
    void regeneratesHouseholdJoinKeyAndUpdatesModules() {
        when(householdRepository.findById(1L)).thenReturn(Optional.of(household));
        when(householdRepository.save(any(Household.class))).thenAnswer(inv -> inv.getArgument(0));

        AdminHouseholdDto rotated = adminService.regenerateHouseholdJoinKey(1L);
        assertNotEquals("old-key", rotated.getHouseholdJoinKey());

        AdminHouseholdModulesRequest modReq = new AdminHouseholdModulesRequest();
        modReq.setEnableWaysToCare(true);
        modReq.setEnableMeal(false);
        AdminHouseholdDto updated = adminService.updateHouseholdModules(1L, modReq);
        assertTrue(updated.getEnableWaysToCare());
        assertFalse(updated.getEnableMeal());
    }

    @Test
    void sendsBroadcastToHouseholdAndCleansExpiredTokens() {
        when(householdRepository.findById(1L)).thenReturn(Optional.of(household));

        AdminBroadcastRequest req = new AdminBroadcastRequest();
        req.setScope("HOUSEHOLD");
        req.setTargetId(1L);
        req.setTitle("Mise à jour");
        req.setMessage("Nouvelle version disponible");
        req.setType("GENERIC");

        AdminActionResultDto result = adminService.sendBroadcastNotification(req);
        assertEquals(2, result.getAffectedCount());
        verify(firebaseMessagingService, times(2))
                .sendNotificationWithNavigation(any(), eq("Mise à jour"), eq("Nouvelle version disponible"), eq("GENERIC"), isNull());

        when(refreshTokenRepository.deleteByExpiryDateBefore(any(Instant.class))).thenReturn(4);
        AdminActionResultDto cleanup = adminService.cleanupExpiredTokens();
        assertEquals(4, cleanup.getAffectedCount());
    }

    @Test
    void mapsLastLoginAtForAdminUsers() {
        Instant loginInstant = Instant.parse("2026-12-15T15:30:00Z");
        adminUser.setLastLoginAt(loginInstant);
        regularUser.setLastLoginAt(null);

        when(userRepository.findAll()).thenReturn(List.of(adminUser, regularUser));
        when(refreshTokenRepository.countByUserId(10L)).thenReturn(2L);
        when(refreshTokenRepository.countByUserId(20L)).thenReturn(0L);
        when(deviceTokenRepository.countByUserId(any())).thenReturn(1L);

        List<AdminUserDto> users = adminService.getUsers();
        assertEquals(2, users.size());
        assertEquals(loginInstant, users.get(0).getLastLoginAt());
        assertNull(users.get(1).getLastLoginAt());
    }

    @Test
    void preventsDeletingSelfOrAdminAndDeletesRegularUser() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(adminUser));
        assertThrows(IllegalArgumentException.class, () -> adminService.deleteUser(10L, adminUser));

        CTMUser otherAdmin = new CTMUser();
        otherAdmin.setId(30L);
        otherAdmin.setEmail("otheradmin@example.com");
        otherAdmin.setRole(UserRole.ADMIN);
        when(userRepository.findById(30L)).thenReturn(Optional.of(otherAdmin));
        assertThrows(IllegalArgumentException.class, () -> adminService.deleteUser(30L, adminUser));

        when(userRepository.findById(20L)).thenReturn(Optional.of(regularUser));
        AdminActionResultDto result = adminService.deleteUser(20L, adminUser);
        assertEquals(1, result.getAffectedCount());
        assertTrue(result.getMessage().contains("partner@example.com"));
        verify(ctmUserService).deleteUserAccount(20L, regularUser);
    }
}
