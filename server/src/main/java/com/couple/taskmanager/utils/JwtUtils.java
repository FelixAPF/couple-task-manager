package com.couple.taskmanager.utils;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Function;

@Component
public class JwtUtils {
    private final SecretKey signingKey;
    private final long jwtExpiration; // Read from properties

    public JwtUtils(
            @Value("${app.jwt.secret}") String secretKey,
            @Value("${app.jwt.expiration-ms}") long jwtExpiration) {
        byte[] decoded;
        try {
            decoded = java.util.Base64.getDecoder().decode(secretKey.strip());
        } catch (IllegalArgumentException invalid) {
            throw new IllegalArgumentException("JWT_SECRET must be valid Base64");
        }
        if (decoded.length < 32 || java.util.stream.IntStream.range(0, decoded.length).allMatch(i -> decoded[i] == decoded[0])
                || jwtExpiration <= 0) {
            throw new IllegalArgumentException("Require a 256-bit or longer JWT_SECRET and positive JWT lifetime");
        }
        signingKey = new javax.crypto.spec.SecretKeySpec(decoded, "HmacSHA256");
        this.jwtExpiration = jwtExpiration;
    }

    public String extractUsername(String token) {
        return extractClaim(token, Claims::getSubject);
    }

    public Date extractExpiration(String token) {
        return extractClaim(token, Claims::getExpiration);
    }


    public <T> T extractClaim(String token, Function<Claims, T> claimsResolver) {
        final Claims claims = extractAllClaims(token);
        return claimsResolver.apply(claims);
    }

    private Claims extractAllClaims(String token) {
        var signed = Jwts.parser()
                .verifyWith(signingKey)
                .build()
                .parseSignedClaims(token);
        Claims claims = signed.getPayload();
        if (!Jwts.SIG.HS256.getId().equals(signed.getHeader().getAlgorithm())
                || claims.getExpiration() == null || claims.getSubject() == null) {
            throw new io.jsonwebtoken.JwtException("Invalid access token");
        }
        return claims;
    }

    private Boolean isTokenExpired(String token) {
        return extractExpiration(token).before(new Date());
    }

    public Boolean validateToken(String token, UserDetails userDetails) {
        final String username = extractUsername(token);
        return (username.equals(userDetails.getUsername()) && !isTokenExpired(token));
    }

    public String generateToken(String userName, String role){
        Map<String,Object> claims=new HashMap<>();
        claims.put("role", role);
        return createToken(claims,userName);
    }


    private String createToken(Map<String, Object> claims, String userName) {
        return Jwts.builder()
                .claims(claims)
                .subject(userName)
                .issuedAt(new Date(System.currentTimeMillis()))
                .expiration(new Date(System.currentTimeMillis() + jwtExpiration))
                .signWith(signingKey, Jwts.SIG.HS256)
                .compact();
    }
}
