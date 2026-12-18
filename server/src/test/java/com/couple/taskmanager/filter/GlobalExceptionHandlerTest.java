package com.couple.taskmanager.filter;

import com.couple.taskmanager.exception.GlobalExceptionHandler;
import com.couple.taskmanager.exception.TokenRefreshException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.web.context.request.ServletWebRequest;

import java.util.Map;
import java.util.NoSuchElementException;

import static org.junit.jupiter.api.Assertions.*;

class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    private ServletWebRequest request(String uri) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRequestURI(uri);
        return new ServletWebRequest(req);
    }

    @Test
    void returns401ForAuthenticationAndTokenRefreshExceptions() {
        ResponseEntity<Map<String, Object>> authResp = handler.handleAuthenticationException(
                new BadCredentialsException("Bad credentials"), request("/auth/login")
        );
        assertEquals(HttpStatus.UNAUTHORIZED, authResp.getStatusCode());

        ResponseEntity<Map<String, Object>> refreshResp = handler.handleTokenRefreshException(
                new TokenRefreshException("Expired"), request("/auth/refresh")
        );
        assertEquals(HttpStatus.UNAUTHORIZED, refreshResp.getStatusCode());
    }

    @Test
    void unexpectedErrorsDoNotExposeExceptionDetails() {
        var response = handler.handleGeneralException(
                new IllegalStateException("internal details"), request("/api"));
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
        assertEquals("An unexpected error occurred.", response.getBody().get("message"));
    }

    @Test
    void returns403ForAccessDeniedAnd404ForNotFoundAnd400ForBadRequest() {
        assertEquals(HttpStatus.FORBIDDEN,
                handler.handleAccessDeniedException(new AccessDeniedException("Denied"), request("/api")).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND,
                handler.handleNoSuchElementException(new NoSuchElementException("Missing"), request("/api")).getStatusCode());
        assertEquals(HttpStatus.BAD_REQUEST,
                handler.handleIllegalArgumentException(new IllegalArgumentException("Invalid"), request("/api")).getStatusCode());
    }
}
