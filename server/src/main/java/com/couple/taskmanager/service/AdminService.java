package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.UserRole;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.AdminMetricDto;
import com.couple.taskmanager.model.dto.admin.*;
import com.couple.taskmanager.repository.*;
import com.couple.taskmanager.repository.blindbox.UserCollectionItemRepository;
import com.google.firebase.FirebaseApp;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class AdminService {

    private final HouseholdRepository householdRepository;
    private final CTMUserRepository userRepository;
    private final RecipeRepository recipeRepository;
    private final TaskRepository taskRepository;
    private final MealRepository mealRepository;
    private final ShoppingItemRepository shoppingItemRepository;
    private final LetterRepository letterRepository;
    private final ReceiptRepository receiptRepository;
    private final UserCollectionItemRepository userCollectionItemRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final DeviceTokenRepository deviceTokenRepository;
    private final VersionService versionService;
    private final BlindBoxService blindBoxService;
    private final FirebaseMessagingService firebaseMessagingService;
    private final CTMUserService userService;
    private final String geminiApiKey;

    public AdminService(
            HouseholdRepository householdRepository,
            CTMUserRepository userRepository,
            RecipeRepository recipeRepository,
            TaskRepository taskRepository,
            MealRepository mealRepository,
            ShoppingItemRepository shoppingItemRepository,
            LetterRepository letterRepository,
            ReceiptRepository receiptRepository,
            UserCollectionItemRepository userCollectionItemRepository,
            RefreshTokenRepository refreshTokenRepository,
            DeviceTokenRepository deviceTokenRepository,
            VersionService versionService,
            BlindBoxService blindBoxService,
            FirebaseMessagingService firebaseMessagingService,
            CTMUserService userService,
            @Value("${gemini.api.key:}") String geminiApiKey) {
        this.householdRepository = householdRepository;
        this.userRepository = userRepository;
        this.recipeRepository = recipeRepository;
        this.taskRepository = taskRepository;
        this.mealRepository = mealRepository;
        this.shoppingItemRepository = shoppingItemRepository;
        this.letterRepository = letterRepository;
        this.receiptRepository = receiptRepository;
        this.userCollectionItemRepository = userCollectionItemRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.deviceTokenRepository = deviceTokenRepository;
        this.versionService = versionService;
        this.blindBoxService = blindBoxService;
        this.firebaseMessagingService = firebaseMessagingService;
        this.userService = userService;
        this.geminiApiKey = geminiApiKey;
    }

    public List<AdminMetricDto> getHouseholdMetrics() {
        return householdRepository.findAll().stream()
                .map(household -> new AdminMetricDto(
                        household.getName(),
                        household.getUsers() != null ? household.getUsers().size() : 0,
                        recipeRepository.countByHouseholdId(household.getId())))
                .toList();
    }

    public AdminOverviewDto getOverview() {
        List<CTMUser> users = userRepository.findAll();
        long adminCount = users.stream().filter(u -> u.getRole() == UserRole.ADMIN).count();

        return new AdminOverviewDto(
                householdRepository.count(),
                users.size(),
                adminCount,
                recipeRepository.count(),
                taskRepository.count(),
                mealRepository.count(),
                shoppingItemRepository.count(),
                shoppingItemRepository.countByBoughtFalse(),
                letterRepository.count(),
                receiptRepository.count(),
                userCollectionItemRepository.count(),
                refreshTokenRepository.count(),
                deviceTokenRepository.count(),
                versionService.get(),
                blindBoxService.isPartnerInspectionAllowed(),
                geminiApiKey != null && !geminiApiKey.isBlank(),
                !FirebaseApp.getApps().isEmpty()
        );
    }

    public List<AdminHouseholdDto> getHouseholds() {
        return householdRepository.findAll().stream()
                .sorted(Comparator.comparing(Household::getId))
                .map(this::toAdminHouseholdDto)
                .toList();
    }

    @Transactional
    public AdminHouseholdDto updateHouseholdModules(Long householdId, AdminHouseholdModulesRequest request) {
        Household household = householdRepository.findById(householdId)
                .orElseThrow(() -> new NoSuchElementException("Household not found"));

        if (request.getEnableMeal() != null) household.setEnableMeal(request.getEnableMeal());
        if (request.getEnableTasks() != null) household.setEnableTasks(request.getEnableTasks());
        if (request.getEnableShoppingList() != null) household.setEnableShoppingList(request.getEnableShoppingList());
        if (request.getEnableWaysToCare() != null) household.setEnableWaysToCare(request.getEnableWaysToCare());
        if (request.getEnableToDoList() != null) household.setEnableToDoList(request.getEnableToDoList());
        if (request.getEnableWishList() != null) household.setEnableWishList(request.getEnableWishList());
        if (request.getEnableTravelChecklist() != null) household.setEnableTravelChecklist(request.getEnableTravelChecklist());
        if (request.getEnableFoodIntakeTracking() != null) household.setEnableFoodIntakeTracking(request.getEnableFoodIntakeTracking());

        return toAdminHouseholdDto(householdRepository.save(household));
    }

    @Transactional
    public AdminHouseholdDto regenerateHouseholdJoinKey(Long householdId) {
        Household household = householdRepository.findById(householdId)
                .orElseThrow(() -> new NoSuchElementException("Household not found"));
        household.setHouseholdJoinKey(UUID.randomUUID().toString());
        return toAdminHouseholdDto(householdRepository.save(household));
    }

    public List<AdminUserDto> getUsers() {
        return userRepository.findAll().stream()
                .sorted(Comparator.comparing(CTMUser::getId))
                .map(this::toAdminUserDto)
                .toList();
    }

    @Transactional
    public AdminUserDto updateUserRole(Long userId, UserRole newRole, CTMUser actor) {
        if (newRole == null) {
            throw new IllegalArgumentException("Role is required");
        }
        if (actor != null && actor.getId().equals(userId) && newRole != UserRole.ADMIN) {
            throw new IllegalArgumentException("Cannot demote your own admin role");
        }
        CTMUser user = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found"));
        user.setRole(newRole);
        return toAdminUserDto(userRepository.save(user));
    }

    @Transactional
    public AdminUserDto adjustUserRewardPoints(Long userId, Integer delta) {
        if (delta == null) {
            throw new IllegalArgumentException("Delta is required");
        }
        CTMUser user = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found"));
        int currentPoints = user.getRewardPoints() != null ? user.getRewardPoints() : 0;
        user.setRewardPoints(Math.max(0, currentPoints + delta));
        return toAdminUserDto(userRepository.save(user));
    }

    @Transactional
    public AdminActionResultDto revokeUserSessions(Long userId) {
        CTMUser user = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found"));
        int revoked = refreshTokenRepository.deleteByUser(user);
        return new AdminActionResultDto("Sessions revoked for " + user.getEmail(), revoked);
    }

    @Transactional
    public AdminActionResultDto deleteUser(Long userId, CTMUser actor) {
        CTMUser target = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found"));
        if (actor != null && actor.getId().equals(userId)) {
            throw new IllegalArgumentException("Impossible de supprimer votre propre compte.");
        }
        if (target.getRole() == UserRole.ADMIN) {
            throw new IllegalArgumentException("Impossible de supprimer un administrateur directement. Rétrogradez-le d'abord en utilisateur.");
        }
        String email = target.getEmail();
        userService.deleteUserAccount(userId, target);
        return new AdminActionResultDto("Utilisateur supprimé : " + email, 1);
    }

    @Transactional
    public AdminActionResultDto cleanupExpiredTokens() {
        int purged = refreshTokenRepository.deleteByExpiryDateBefore(Instant.now());
        return new AdminActionResultDto("Expired refresh tokens purged", purged);
    }

    public AdminActionResultDto sendBroadcastNotification(AdminBroadcastRequest request) {
        if (request == null || request.getTitle() == null || request.getTitle().isBlank()
                || request.getMessage() == null || request.getMessage().isBlank()) {
            throw new IllegalArgumentException("Title and message are required");
        }

        String scope = request.getScope() == null ? "ALL" : request.getScope().trim().toUpperCase();
        String type = (request.getType() == null || request.getType().isBlank())
                ? "GENERIC"
                : request.getType().trim().toUpperCase();

        List<CTMUser> recipients = switch (scope) {
            case "USER" -> {
                if (request.getTargetId() == null) {
                    throw new IllegalArgumentException("Target user ID is required");
                }
                CTMUser user = userRepository.findById(request.getTargetId())
                        .orElseThrow(() -> new NoSuchElementException("User not found"));
                yield List.of(user);
            }
            case "HOUSEHOLD" -> {
                if (request.getTargetId() == null) {
                    throw new IllegalArgumentException("Target household ID is required");
                }
                Household household = householdRepository.findById(request.getTargetId())
                        .orElseThrow(() -> new NoSuchElementException("Household not found"));
                yield household.getUsers() != null ? household.getUsers() : List.of();
            }
            case "ALL" -> userRepository.findAll();
            default -> throw new IllegalArgumentException("Invalid broadcast scope: " + scope);
        };

        String title = request.getTitle().trim();
        String message = request.getMessage().trim();
        for (CTMUser recipient : recipients) {
            firebaseMessagingService.sendNotificationWithNavigation(recipient, title, message, type, null);
        }

        return new AdminActionResultDto("Notification sent", recipients.size());
    }

    private AdminHouseholdDto toAdminHouseholdDto(Household household) {
        Long householdId = household.getId();
        List<AdminHouseholdDto.AdminHouseholdMemberSummaryDto> members = household.getUsers() == null
                ? List.of()
                : household.getUsers().stream()
                        .map(u -> new AdminHouseholdDto.AdminHouseholdMemberSummaryDto(
                                u.getId(),
                                u.getName(),
                                u.getEmail(),
                                u.getRole() != null ? u.getRole().name() : UserRole.USER.name(),
                                u.getRewardPoints() != null ? u.getRewardPoints() : 0))
                        .toList();

        return new AdminHouseholdDto(
                householdId,
                household.getName(),
                household.getHouseholdJoinKey(),
                household.getCreatedDated(),
                members.size(),
                recipeRepository.countByHouseholdId(householdId),
                taskRepository.countByHouseholdId(householdId),
                mealRepository.countByHouseholdId(householdId),
                shoppingItemRepository.countByHouseholdId(householdId),
                household.getEnableMeal(),
                household.getEnableTasks(),
                household.getEnableShoppingList(),
                household.getEnableWaysToCare(),
                household.getEnableToDoList(),
                household.getEnableWishList(),
                household.getEnableTravelChecklist(),
                household.getEnableFoodIntakeTracking(),
                members
        );
    }

    private AdminUserDto toAdminUserDto(CTMUser user) {
        Household household = user.getHousehold();
        return new AdminUserDto(
                user.getId(),
                user.getName(),
                user.getEmail(),
                user.getRole() != null ? user.getRole().name() : UserRole.USER.name(),
                household != null ? household.getId() : null,
                household != null ? household.getName() : null,
                user.getRewardPoints() != null ? user.getRewardPoints() : 0,
                user.getRewardColor(),
                user.getImageUrl(),
                refreshTokenRepository.countByUserId(user.getId()),
                deviceTokenRepository.countByUserId(user.getId()),
                user.getLastLoginAt()
        );
    }
}
