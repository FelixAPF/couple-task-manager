package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.TokenRefreshException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.RefreshToken;
import com.couple.taskmanager.model.dto.RefreshTokenRequest;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.RefreshTokenRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class RefreshTokenRotationIntegrationTest {
    @Autowired
    private CTMUserRepository users;

    @Autowired
    private RefreshTokenRepository tokens;

    @Autowired
    private RefreshTokenService service;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void concurrentRequestsCanConsumeATokenOnlyOnce() throws Exception {
        final String originalToken = "concurrent-refresh-token";
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            CTMUser user = new CTMUser();
            user.setEmail("refresh-concurrency@example.com");
            user.setPassword("test-hash");
            users.save(user);

            RefreshToken token = new RefreshToken();
            token.setUser(user);
            token.setToken(originalToken);
            token.setExpiryDate(Instant.now().plusSeconds(60));
            tokens.save(token);
        });

        var ready = new CountDownLatch(2);
        Callable<Boolean> rotate = () -> {
            RefreshTokenRequest request = new RefreshTokenRequest();
            request.setRefreshToken(originalToken);
            ready.countDown();
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            try {
                service.rotateRefreshToken(request);
                return true;
            } catch (TokenRefreshException ex) {
                return false;
            }
        };
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(rotate);
            var second = executor.submit(rotate);
            var outcomes = List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
            assertTrue(outcomes.containsAll(List.of(true, false)));
        }
    }
}
