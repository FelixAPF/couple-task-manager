package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.StorageException;
import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.StorageProperties;
import jakarta.persistence.EntityManager;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.Iterator;
import java.util.Properties;
import java.util.UUID;

@Service
public class FileServiceImpl implements IFileService, ApplicationRunner {
    private static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final long MAX_PIXELS = 24_000_000;
    private static final String CATALOG = "catalog";
    private final Path rootLocation;
    private final PublicHttpFetchService publicHttpFetchService;
    private final EntityManager entityManager;
    private final Properties legacyOwners = new Properties();

    public FileServiceImpl(StorageProperties properties, PublicHttpFetchService publicHttpFetchService,
                           EntityManager entityManager) {
        if (properties.getLocation().isBlank()) {
            throw new StorageException("File storage location is empty.");
        }
        this.rootLocation = Path.of(properties.getLocation()).toAbsolutePath().normalize();
        this.publicHttpFetchService = publicHttpFetchService;
        this.entityManager = entityManager;
    }

    @Override
    public void run(ApplicationArguments args) throws IOException {
        directory(rootLocation);
        Path index = rootLocation.resolve(".legacy-file-owners");
        if (isStoredFile(index)) {
            try (var input = Files.newInputStream(index, LinkOption.NOFOLLOW_LINKS)) {
                legacyOwners.load(input);
            }
            return;
        }

        for (String entity : new String[]{"Recipe", "CTMUser", "FoodIntakeUnit"}) {
            for (Object[] row : entityManager.createQuery(
                    "select asset.imageUrl, asset.household.id from " + entity
                            + " asset where asset.imageUrl is not null and asset.household is not null", Object[].class)
                    .getResultList()) {
                recordLegacyOwner((String) row[0], "household-" + row[1]);
            }
        }
        for (String entity : new String[]{"BlindBox", "BlindBoxItem"}) {
            for (String url : entityManager.createQuery(
                    "select asset.imageUrl from " + entity + " asset where asset.imageUrl is not null", String.class)
                    .getResultList()) {
                recordLegacyOwner(url, CATALOG);
            }
        }

        for (String url : entityManager.createQuery(
                "select asset.bannerUrl from BlindBoxCollection asset where asset.bannerUrl is not null",
                String.class).getResultList()) {
            recordLegacyOwner(url, CATALOG);
        }

        Path temporary = Files.createTempFile(rootLocation, ".legacy-file-owners-", ".tmp");
        try {
            try (var output = Files.newOutputStream(temporary)) {
                legacyOwners.store(output, "Legacy file ownership");
            }
            Files.move(temporary, index, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    private void recordLegacyOwner(String url, String owner) {
        try {
            String path = URI.create(url).getPath();
            int files = path == null ? -1 : path.lastIndexOf("/files/");
            if (files < 0) {
                return;
            }
            String filename = path.substring(files + "/files/".length());
            if (validFilename(filename) && isStoredFile(rootLocation.resolve(filename))) {
                legacyOwners.merge(filename, owner, (existing, incoming) ->
                        existing.equals(incoming) ? existing : "conflict");
            }
        } catch (IllegalArgumentException ignored) {
            // Ignore external or malformed references.
        }
    }

    @Override
    public String store(MultipartFile file) {
        return storeUpload(file, householdScope());
    }

    @Override
    public String storeCatalogImage(MultipartFile file) {
        return storeUpload(file, CATALOG);
    }

    private String storeUpload(MultipartFile file, String scope) {
        if (file.isEmpty() || file.getSize() > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Image must be between 1 byte and 10 MiB.");
        }
        try {
            return storeImage(file.getBytes(), scope);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or unsupported image.", e);
        } catch (IOException e) {
            throw new StorageException("Could not write image.", e);
        }
    }

    @Override
    public String storeFromUrl(String urlString) {
        try {
            return storeFromBytes(publicHttpFetchService.fetchImage(urlString).body(), null);
        } catch (IOException | IllegalArgumentException e) {
            return null;
        }
    }

    @Override
    public String storeFromBytes(byte[] data, String extension) {
        try {
            return storeImage(data, householdScope());
        } catch (IOException | IllegalArgumentException e) {
            return null;
        }
    }

    private String storeImage(byte[] data, String scope) throws IOException {
        if (data == null || data.length == 0 || data.length > MAX_BYTES) {
            throw new IllegalArgumentException("Invalid image size.");
        }
        BufferedImage image;
        try {
            image = readImage(ImageIO.createImageInputStream(new ByteArrayInputStream(data)));
        } catch (IOException e) {
            throw new IllegalArgumentException("Invalid image.", e);
        }
        if (image == null) {
            throw new IllegalArgumentException("Unsupported image.");
        }
        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
        ImageIO.write(image, "png", encoded);
        if (encoded.size() > MAX_BYTES) {
            throw new IllegalArgumentException("Encoded image exceeds the storage limit.");
        }
        String filename = UUID.randomUUID() + ".png";
        Files.write(directory(rootLocation.resolve(scope)).resolve(filename), encoded.toByteArray(),
                StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        return filename;
    }

    private static BufferedImage readImage(ImageInputStream stream) throws IOException {
        try (stream) {
            if (stream == null) {
                return null;
            }
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) {
                return null;
            }
            var reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                if ((long) reader.getWidth(0) * reader.getHeight(0) > MAX_PIXELS) {
                    throw new IllegalArgumentException("Image dimensions exceed the limit.");
                }
                return reader.read(0);
            } finally {
                reader.dispose();
            }
        }
    }

    @Override
    public Resource loadImage(String filename, Integer width, boolean catalog) {
        if (!validFilename(filename)) {
            throw missing();
        }
        String legacyOwner = legacyOwners.getProperty(filename);
        String scope = catalog || CATALOG.equals(legacyOwner) ? CATALOG : householdScope();
        Path folder = rootLocation.resolve(scope);
        Path file = folder.resolve(filename);
        if (!Files.isDirectory(folder, LinkOption.NOFOLLOW_LINKS) || !isStoredFile(file)) {
            file = rootLocation.resolve(filename);
            if (!scope.equals(legacyOwner) || !isStoredFile(file)) {
                throw missing();
            }
        }
        return width != null && width > 0 ? thumbnail(file, filename, width) : new FileSystemResource(file);
    }

    private String householdScope() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof CTMUser user)
                || user.getHousehold() == null || user.getHousehold().getId() == null) {
            throw missing();
        }
        return "household-" + user.getHousehold().getId();
    }

    private static boolean validFilename(String name) {
        return name != null && name.length() <= 240 && !name.startsWith(".")
                && !name.matches("(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\..*)?")
                && !name.endsWith(".") && !name.endsWith(" ")
                && name.codePoints().noneMatch(c -> c < 32 || c == 34 || c == 127 || "/\\:%?*<>|".indexOf(c) >= 0);
    }

    private static boolean isStoredFile(Path path) {
        return Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) && Files.isReadable(path);
    }

    private static Path directory(Path path) throws IOException {
        if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
            Files.createDirectories(path);
        }
        if (!Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("Invalid storage directory.");
        }
        return path;
    }

    private static StorageFileNotFoundException missing() {
        return new StorageFileNotFoundException("File not found.");
    }

    private Resource thumbnail(Path originalFile, String filename, int targetWidth) {
        try {

            int safeWidth = Math.min(Math.max(targetWidth, 100), 1200);

            Path thumbDir = directory(originalFile.getParent().resolve("thumbs"));

            String baseName = UUID.nameUUIDFromBytes(filename.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
            Path thumbFile = thumbDir.resolve("w" + safeWidth + "_" + baseName + ".jpg");

            if (isStoredFile(thumbFile)) {
                return new FileSystemResource(thumbFile);
            }

            BufferedImage original = readImage(ImageIO.createImageInputStream(originalFile.toFile()));
            if (original == null || original.getWidth() <= safeWidth) {
                return new FileSystemResource(originalFile);
            }

            int targetHeight = Math.max(1, (int) Math.round((double) original.getHeight() * safeWidth / original.getWidth()));
            BufferedImage resized = new BufferedImage(safeWidth, targetHeight, BufferedImage.TYPE_INT_RGB);

            Graphics2D g2d = resized.createGraphics();
            g2d.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g2d.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g2d.drawImage(original, 0, 0, safeWidth, targetHeight, Color.WHITE, null);
            g2d.dispose();

            // Write atomically via a temp file so parallel card loads don't read a half-written JPEG
            Path tempThumb = Files.createTempFile(thumbDir, "tmp_", ".jpg");
            try {
                Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpg");
                if (writers.hasNext()) {
                    ImageWriter writer = writers.next();
                    ImageWriteParam param = writer.getDefaultWriteParam();
                    param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                    param.setCompressionQuality(0.80f);

                    try (ImageOutputStream ios = ImageIO.createImageOutputStream(tempThumb.toFile())) {
                        writer.setOutput(ios);
                        writer.write(null, new IIOImage(resized, null, null), param);
                    }
                    writer.dispose();
                } else {
                    ImageIO.write(resized, "jpg", tempThumb.toFile());
                }

                Files.move(tempThumb, thumbFile, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(tempThumb);
            }

            return new FileSystemResource(thumbFile);
        } catch (StorageFileNotFoundException e) {
            throw e;
        } catch (Exception e) {
            // Fallback to full-size image if thumbnail generation fails
            return new FileSystemResource(originalFile);
        }
    }

}
