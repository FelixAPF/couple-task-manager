package com.couple.taskmanager.controller;

import com.couple.taskmanager.config.AuthRateLimiter;
import com.couple.taskmanager.enums.UserRole;
import com.couple.taskmanager.model.AuthRequest;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.RefreshToken;
import com.couple.taskmanager.model.dto.JwtResponse;
import com.couple.taskmanager.model.dto.RefreshTokenRequest;
import com.couple.taskmanager.model.dto.RegisterRequestDto;
import com.couple.taskmanager.service.CTMUserService;
import com.couple.taskmanager.service.RefreshTokenService;
import com.couple.taskmanager.utils.JwtUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/auth")
public class AuthController {
    @Autowired
    private AuthRateLimiter authRateLimiter;

    @Autowired
    private CTMUserService userService;

    @Autowired
    private JwtUtils jwtUtils;

    @Autowired
    private AuthenticationManager authenticationManager;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @PostMapping("/register")
    public ResponseEntity<Void> register(@RequestBody RegisterRequestDto requestDto) {
        try {
            userService.register(requestDto);
        } catch (DataIntegrityViolationException ex) {
            if (!userService.registrationEmailExists(requestDto.getEmail())) {
                throw ex;
            }
        }
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/login")
    public ResponseEntity<JwtResponse> authenticateAndGetToken(@RequestBody AuthRequest authRequest) {
        authRateLimiter.checkLogin(authRequest.getEmail());
        Authentication authentication = authenticationManager.authenticate(new UsernamePasswordAuthenticationToken(authRequest.getEmail(), authRequest.getPassword()));
        if (authentication.isAuthenticated()) {
            CTMUser user = (CTMUser) authentication.getPrincipal();
            String token = jwtUtils.generateToken(user.getEmail(), (user.getRole() == null ? UserRole.USER : user.getRole()).name());
            RefreshToken refreshToken = refreshTokenService.createRefreshToken(user.getEmail());
            userService.recordLastLogin(user.getId());

            return ResponseEntity.ok(new JwtResponse(token, refreshToken.getToken()));
        } else {
            throw new UsernameNotFoundException("invalid user request !");
        }
    }

    @PostMapping("/logout")
    public void logout(
            @AuthenticationPrincipal CTMUser user,
            @RequestBody(required = false) RefreshTokenRequest request){
        if (user == null) return;
        if (request != null && request.getRefreshToken() != null && !request.getRefreshToken().isBlank()) {
            refreshTokenService.deleteByTokenAndUser(request.getRefreshToken(), user);
        } else {
            refreshTokenService.deleteByUserId(user.getId());
        }
    }

    @PostMapping("/refresh")
    @Transactional
    public ResponseEntity<JwtResponse> refreshtoken(@RequestBody RefreshTokenRequest request) {
        RefreshToken rotatedToken = refreshTokenService.rotateRefreshToken(request);
        CTMUser user = rotatedToken.getUser();
        String token = jwtUtils.generateToken(user.getEmail(),
                (user.getRole() == null ? UserRole.USER : user.getRole()).name());
        userService.recordLastLogin(user.getId());
        return ResponseEntity.ok(new JwtResponse(token, rotatedToken.getToken()));
    }

    @DeleteMapping("/account")
    public ResponseEntity<?> deleteAccount(@AuthenticationPrincipal CTMUser user){
        userService.deleteUserAccount(user.getId(), user);
        return ResponseEntity.ok().build();
    }
}