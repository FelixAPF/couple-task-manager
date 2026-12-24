package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.StorageProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class FileServiceImplTest {
    @TempDir
    Path storage;
    FileServiceImpl files;

    @BeforeEach
    void setUp() {
        var properties = new StorageProperties();
        properties.setLocation(storage.toString());
        files = new FileServiceImpl(properties, null, null);
    }

    @AfterEach
    void clearAuthentication() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void uploadedImageUsesGeneratedNameAndStaysWithinHousehold() throws IOException {
        authenticate(1);
        String name = files.store(upload("../../avatar.png"));
        String second = files.store(upload("../../avatar.png"));
        assertNotEquals(name, second);
        assertTrue(Files.isRegularFile(storage.resolve("household-1").resolve(name)));
        assertTrue(files.loadImage(name, 105, false).exists());
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage("../" + name, null, false));

        authenticate(2);
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage(name, null, false));
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage(name, 105, false));
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage(name, null, true));
    }

    @Test
    void persistedLegacyIndexAllowsOnlyRecordedOwnerAndSharesCatalog() throws IOException {
        Files.writeString(storage.resolve(".legacy-file-owners"), "old.png=household-1\nshared.png=catalog\n");
        Files.write(storage.resolve("old.png"), upload("old.png").getBytes());
        Files.write(storage.resolve("shared.png"), upload("shared.png").getBytes());
        Files.write(storage.resolve("unowned.png"), upload("unowned.png").getBytes());
        files.run(null);

        authenticate(1);
        assertTrue(files.loadImage("old.png", null, false).exists());
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage("unowned.png", null, false));

        authenticate(2);
        assertThrows(StorageFileNotFoundException.class, () -> files.loadImage("old.png", null, false));
        assertTrue(files.loadImage("shared.png", null, false).exists());
    }

    @Test
    void extractsLegacyFilenamesWithSpacesUtf8AndEncoding() {
        assertEquals("Félix-A (6 of 9).jpg",
                FileServiceImpl.extractLegacyFilename("https://server.coupletaskmanager.com/files/Félix-A (6 of 9).jpg"));
        assertEquals("Félix-A (6 of 9).jpg",
                FileServiceImpl.extractLegacyFilename("https://server.coupletaskmanager.com/files/F%C3%A9lix-A%20(6%20of%209).jpg?w=200&private=1"));
        assertEquals("19805f91-d06a-48d8-8f55-86092702233b-1_all_21852.jpg",
                FileServiceImpl.extractLegacyFilename("https://server.coupletaskmanager.com/files/19805f91-d06a-48d8-8f55-86092702233b-1_all_21852.jpg"));
        assertNull(FileServiceImpl.extractLegacyFilename("https://server.coupletaskmanager.com/files/../../secret.png"));
    }

    @Test
    void storesLargeOpaqueImagesAsCompactJpegs() throws IOException {
        authenticate(1);
        BufferedImage large = new BufferedImage(3200, 2400, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream jpegBytes = new ByteArrayOutputStream();
        ImageIO.write(large, "jpg", jpegBytes);
        String name = files.store(new MockMultipartFile("file", "Félix-A (6 of 9).jpg", "image/jpeg", jpegBytes.toByteArray()));
        assertTrue(name.endsWith(".jpg"));
        assertTrue(Files.isRegularFile(storage.resolve("household-1").resolve(name)));
        BufferedImage saved = ImageIO.read(storage.resolve("household-1").resolve(name).toFile());
        assertNotNull(saved);
        assertEquals(2048, saved.getWidth());
    }

    @Test
    void decodesWebpCatalogImageWithTwelveMonkeysPlugin() throws IOException {
        // Minimal valid 1x1 lossless WebP (VP8L)
        byte[] webp = java.util.Base64.getDecoder().decode("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=");
        String name = files.storeCatalogImage(new MockMultipartFile("file", "card.jpg", "image/jpeg", webp));
        assertTrue(name.endsWith(".jpg") || name.endsWith(".png"));
        assertTrue(Files.isRegularFile(storage.resolve("catalog").resolve(name)));
        BufferedImage saved = ImageIO.read(storage.resolve("catalog").resolve(name).toFile());
        assertNotNull(saved);
        assertEquals(1, saved.getWidth());
        assertEquals(1, saved.getHeight());
    }

    @Test
    void rejectsInvalidBytesWithDescriptiveBadRequestMessage() {
        var file = new MockMultipartFile("file", "bad.jpg", "image/jpeg", "not an image".getBytes());
        var ex = assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> files.storeCatalogImage(file));
        assertEquals(org.springframework.http.HttpStatus.BAD_REQUEST, ex.getStatusCode());
        assertNotNull(ex.getReason());
        assertTrue(ex.getReason().contains("Unsupported image."));
    }

    private static void authenticate(long householdId) {
        var household = new Household();
        household.setId(householdId);
        var user = new CTMUser();
        user.setHousehold(household);
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated(user, null, user.getAuthorities()));
    }

    private static MockMultipartFile upload(String name) throws IOException {
        var png = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(128, 128, BufferedImage.TYPE_INT_RGB), "png", png);
        return new MockMultipartFile("file", name, "image/png", png.toByteArray());
    }
}
