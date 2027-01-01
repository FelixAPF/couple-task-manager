package com.couple.taskmanager.utils;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.URISyntaxException;

/** Validates stored links without fetching them. Imports still use PublicHttpFetchService. */
public final class RecipeSourceUrl {
    private RecipeSourceUrl() {}

    public static String normalize(String value) {
        if (value == null || value.isBlank()) return null;
        String url = value.strip();
        if (url.length() <= 4096) {
            try {
                URI uri = new URI(url);
                if (("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                        && uri.getHost() != null && uri.getRawUserInfo() == null
                        && uri.getPort() != 0 && uri.getPort() <= 65535) {
                    return url;
                }
            } catch (URISyntaxException ignored) {
                // Keep private query parameters out of the error message.
            }
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Lien de recette invalide.");
    }
}
