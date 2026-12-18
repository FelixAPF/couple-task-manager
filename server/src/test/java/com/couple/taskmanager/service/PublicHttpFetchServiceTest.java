package com.couple.taskmanager.service;

import org.junit.jupiter.api.Test;

import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class PublicHttpFetchServiceTest {
    @Test
    void rejectsNonPublicAddressRanges() throws Exception {
        for (String ip : new String[]{"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.0.1",
                "100.64.0.1", "169.254.169.254", "198.18.0.1", "::1", "::ffff:127.0.0.1",
                "fc00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::1"}) {
            assertFalse(PublicHttpFetchService.isPublicAddress(InetAddress.getByName(ip)), ip);
        }
        assertTrue(PublicHttpFetchService.isPublicAddress(InetAddress.getByName("8.8.8.8")));
        assertTrue(PublicHttpFetchService.isPublicAddress(InetAddress.getByName("2606:4700:4700::1111")));
    }

    @Test
    void rejectsUnsafeUrlFormsBeforeOpeningAConnection() {
        for (String url : new String[]{"file:///etc/passwd", "http://localhost", "http://127.1",
                "https://[::1]/", "http://[::ffff:127.0.0.1]/", "http://2130706433",
                "https://example.org:8443", "https://user@example.org", "http://printer.local."}) {
            assertThrows(IllegalArgumentException.class,
                    () -> PublicHttpFetchService.requirePublicUrlSyntax(URI.create(url)), url);
        }
        URI publicUrl = URI.create("https://example.org/recipe");
        assertEquals(publicUrl, PublicHttpFetchService.requirePublicUrlSyntax(publicUrl));
    }

    @Test
    void requiresImageBytesToMatchAllowedResponseType() {
        byte[] gif = "GIF89a".getBytes(StandardCharsets.US_ASCII);
        assertTrue(PublicHttpFetchService.matchesImageSignature(gif, "image/gif"));
        assertFalse(PublicHttpFetchService.matchesImageSignature(gif, "image/png"));
        assertFalse(PublicHttpFetchService.matchesImageSignature("<svg>".getBytes(StandardCharsets.US_ASCII), "image/svg+xml"));
    }
}
