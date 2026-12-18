package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.UserRole;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.RegisterRequestDto;
import com.couple.taskmanager.repository.*;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

@Service
public class CTMUserService implements UserDetailsService {

    @Autowired
    private CTMUserRepository ctmUserRepository;

    @Autowired
    private HouseholdRepository householdRepository;

    @Autowired
    private PasswordEncoder passwordEncoder;


    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private MealRepository mealRepository;

    @Autowired
    private RecipeRepository recipeRepository;

    @Autowired
    private NotificationRepository notificationRepository;

    @Autowired
    private DeviceTokenRepository deviceTokenRepository;

    @Autowired
    private LetterRepository letterRepository;

    @Autowired
    private TaskListRepository taskListRepository;

    @PersistenceContext
    private EntityManager entityManager;

    public CTMUser getCurrentUser(){
        return (CTMUser) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
    }

    public CTMUser get(Long id, CTMUser user) {
        return ctmUserRepository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("No user with id " + id));
    }


    public List<CTMUser> list(CTMUser user) {
        return ctmUserRepository.findAll();
    }


    public CTMUser update(Long id, CTMUser user) {
        if (!ctmUserRepository.existsById(id)) {
            throw new NoSuchElementException("No user with id " + id);
        }
        user.setPassword(passwordEncoder.encode(user.getPassword())); // Re-encode if password is changed
        return ctmUserRepository.save(user);
    }


    public void delete(Long id) {
        ctmUserRepository.deleteById(id);
    }


    public CTMUser create(CTMUser user) {
        // Check if email already exists
        Optional<CTMUser> existingUser = ctmUserRepository.findByEmail(user.getEmail());
        if(existingUser.isPresent()){
            throw new IllegalStateException("User with email " + user.getEmail() + " already exists");
        }
        // Encode the password before saving
        user.setPassword(passwordEncoder.encode(user.getPassword()));
        // Set default role
        if(user.getRole() == null){
            user.setRole(UserRole.USER);
        }
        return ctmUserRepository.save(user);
    }

    @Transactional
    public void register(RegisterRequestDto request) {
        Household household = request.isCreateNewHousehold()
                ? newHousehold(request.getNewHouseholdName())
                : invitedHousehold(request.getHouseholdToken());

        String email = request.getEmail();
        String password = request.getPassword();
        String name = request.getName();
        if (email == null || email.isBlank() || email.length() > 254 || !email.contains("@")
                || name == null || name.isBlank() || name.length() > 255
                || password == null || password.isBlank() || password.codePointCount(0, password.length()) < 15
                || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("Invalid registration details.");
        }

        String encodedPassword = passwordEncoder.encode(password);
        if (registrationEmailExists(email)) {
            return;
        }

        if (household.getId() == null) {
            householdRepository.save(household);
        }

        CTMUser user = new CTMUser();
        user.setEmail(email);
        user.setPassword(encodedPassword);
        user.setName(name);
        user.setRole(UserRole.USER);
        user.setBirthDay(request.getBirthDay());
        user.setHousehold(household);
        ctmUserRepository.save(user);
    }

    public boolean registrationEmailExists(String email) {
        return ctmUserRepository.existsByEmail(email);
    }

    private Household invitedHousehold(String invitation) {
        if (invitation == null || invitation.isBlank() || invitation.length() > 255) {
            throw new AccessDeniedException("Joining a household requires a valid invitation.");
        }
        return householdRepository.findByToken(invitation)
                .orElseThrow(() -> new AccessDeniedException("Invalid invitation."));
    }

    private Household newHousehold(String name) {
        if (name == null || name.isBlank() || name.length() > 255) {
            throw new IllegalArgumentException("Invalid registration details.");
        }

        Household household = new Household();
        household.setName(name.strip());
        household.setHouseholdJoinKey(UUID.randomUUID().toString());
        household.setCreatedDated(new Date());
        return household;
    }

    @Transactional
    public void deleteUserAccount(Long userId, CTMUser user) {
        CTMUser managedUser = ctmUserRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found"));

        // ---------------------------------------------------------------------
        // 0. PRE-CLEANUP: Notifications, Tokens, Letters
        // ---------------------------------------------------------------------

        // 1. Delete Notifications
        List<Notification> notifications = notificationRepository.findByUserOrderByCreatedDateDesc(managedUser);
        if (notifications != null && !notifications.isEmpty()) {
            notificationRepository.deleteAll(notifications);
        }

        // 2. Delete Device Tokens (Push Notifications)
        List<DeviceToken> tokens = deviceTokenRepository.findAllByUser(managedUser);
        if (tokens != null && !tokens.isEmpty()) {
            deviceTokenRepository.deleteAll(tokens);
        }

        // 3. Delete Letters (Sent & Received)
        // Sent letters
        List<Letter> sentLetters = letterRepository.findBySenderOrderByCreatedDateDesc(managedUser);
        if (sentLetters != null && !sentLetters.isEmpty()) {
            letterRepository.deleteAll(sentLetters);
        }

        // Received letters (Unopened)
        List<Letter> receivedUnopened = letterRepository.findByReceiverAndOpenedFalseOrderByCreatedDateDesc(managedUser);
        if (receivedUnopened != null && !receivedUnopened.isEmpty()) {
            letterRepository.deleteAll(receivedUnopened);
        }

        // Received letters (Opened)
        List<Letter> receivedOpened = letterRepository.findByReceiverAndOpenedTrueOrderByCreatedDateDesc(managedUser);
        if (receivedOpened != null && !receivedOpened.isEmpty()) {
            letterRepository.deleteAll(receivedOpened);
        }


        if (managedUser.getTaskLists() != null && !managedUser.getTaskLists().isEmpty()) {
            List<TaskList> listsToDelete = new ArrayList<>(managedUser.getTaskLists());

            for (TaskList list : listsToDelete) {
                // A. Récupérer les tâches de la liste pour les supprimer ensuite
                List<Task> tasksToDelete = new ArrayList<>();
                if (list.getTasks() != null) {
                    tasksToDelete.addAll(list.getTasks());

                    // B. IMPORTANT : Vider la liste et SAUVEGARDER
                    list.getTasks().clear();
                    taskListRepository.saveAndFlush(list);
                }

                // C. Supprimer les tâches orphelines
                if (!tasksToDelete.isEmpty()) {
                    taskRepository.deleteAll(tasksToDelete);
                }

                // D. Supprimer la liste
                taskListRepository.delete(list);
            }

            managedUser.getTaskLists().clear();
        }

        // Clean up user-scoped sessions, integrations, blind-box, finance, and activity links
        entityManager.createQuery("DELETE FROM RefreshToken r WHERE r.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM SpotifyConnection s WHERE s.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM UserKeyInventory k WHERE k.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM UserCollectionItem c WHERE c.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM PersonalExpense pe WHERE pe.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM PersonalExpensePreset pep WHERE pep.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM PaycheckConfig pc WHERE pc.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM BankAccount ba WHERE ba.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM PendingTransfer pt WHERE pt.fromUser.id = :uid OR pt.toUser.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE PendingTransfer pt SET pt.createdBy = null WHERE pt.createdBy.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE PendingTransfer pt SET pt.markedPaidBy = null WHERE pt.markedPaidBy.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE PendingTransfer pt SET pt.validatedBy = null WHERE pt.validatedBy.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM FoodIntakeUnit f WHERE f.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM FoodIntakeUnitGoal fg WHERE fg.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM WayToCare w WHERE w.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM Item i WHERE i.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM TaskHistory th WHERE th.completedBy.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM TaskAssign ta WHERE ta.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("DELETE FROM TripItem ti WHERE ti.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createNativeQuery("DELETE FROM trip_participants WHERE user_id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE Task t SET t.assignee = null WHERE t.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE Task t SET t.claimedBy = null WHERE t.claimedBy.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE Meal m SET m.assignedUser = null WHERE m.assignedUser.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE ReceiptItem ri SET ri.assignee = null WHERE ri.assignee.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE ElectricityTransaction et SET et.user = null WHERE et.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE GroceryTransaction gt SET gt.user = null WHERE gt.user.id = :uid").setParameter("uid", userId).executeUpdate();
        entityManager.createQuery("UPDATE HouseholdTransaction ht SET ht.user = null WHERE ht.user.id = :uid").setParameter("uid", userId).executeUpdate();

        // 3. Gestion du Foyer
        Household household = managedUser.getHousehold();
        if (household != null) {
            // Remove user from the list in memory
            household.getUsers().remove(managedUser);
            managedUser.setHousehold(null);

            // Check if household is empty and delete only when no shared household rows remain
            if (household.getUsers().isEmpty()) {
                Long hid = household.getId();
                boolean hasSharedData =
                        recipeRepository.countByHouseholdId(hid) > 0
                        || taskRepository.countByHouseholdId(hid) > 0
                        || mealRepository.countByHouseholdId(hid) > 0;
                if (!hasSharedData) {
                    householdRepository.delete(household);
                } else {
                    householdRepository.save(household);
                }
            } else {
                householdRepository.save(household);
            }
        }

        // 4. Suppression finale
        ctmUserRepository.delete(managedUser);
    }

    @Transactional
    public void recordLastLogin(Long userId) {
        if (userId != null) {
            ctmUserRepository.updateLastLoginAt(userId, Instant.now());
        }
    }

    @Override
    public UserDetails loadUserByUsername(String email) throws UsernameNotFoundException {
        return ctmUserRepository.findByEmail(email)
                .orElseThrow(() -> new UsernameNotFoundException("User not found with email: " + email));
    }
}
