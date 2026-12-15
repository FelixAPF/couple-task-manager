package com.couple.taskmanager.controller;

import com.couple.taskmanager.exception.TokenRefreshException;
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
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/auth")
public class AuthController {
    @Autowired
    private CTMUserService userService;

    @Autowired
    private JwtUtils jwtUtils;

    @Autowired
    private AuthenticationManager authenticationManager;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @PostMapping("/register")
    public ResponseEntity<CTMUser> register(@RequestBody RegisterRequestDto requestDto) {
        return ResponseEntity.ok(userService.register(requestDto));
    }

    @PostMapping("/login")
    public ResponseEntity<JwtResponse> authenticateAndGetToken(@RequestBody AuthRequest authRequest) {
        Authentication authentication = authenticationManager.authenticate(new UsernamePasswordAuthenticationToken(authRequest.getEmail(), authRequest.getPassword()));
        if (authentication.isAuthenticated()) {
            CTMUser user = (CTMUser) authentication.getPrincipal();
            String token = jwtUtils.generateToken(user.getEmail(), user.getRole().name());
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
    public ResponseEntity<JwtResponse> refreshtoken(@RequestBody RefreshTokenRequest request) {
        return refreshTokenService.findByToken(request)
                .map(refreshTokenService::verifyExpiration)
                .map(existingToken -> {
                    CTMUser user = existingToken.getUser();
                    String token = jwtUtils.generateToken(user.getEmail(), user.getRole().name());

                    // Rotate ONLY this device's refresh token so other devices stay signed in
                    RefreshToken rotatedToken = refreshTokenService.rotateRefreshToken(existingToken);
                    userService.recordLastLogin(user.getId());

                    return ResponseEntity.ok(new JwtResponse(token, rotatedToken.getToken()));
                })
                .orElseThrow(() -> new TokenRefreshException("Refresh token is not in database!"));
    }

    @DeleteMapping("/account")
    public ResponseEntity<?> deleteAccount(@AuthenticationPrincipal CTMUser user){
        userService.deleteUserAccount(user.getId(), user);
        return ResponseEntity.ok().build();
    }
}