package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.StorageException;
import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.StorageProperties;
import jakarta.persistence.EntityManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
import javax.imageio.ImageReadParam;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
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
    private static final Logger log = LoggerFactory.getLogger(FileServiceImpl.class);
    private static final long MAX_BYTES = 25L * 1024 * 1024;
    private static final long MAX_STORED_BYTES = 10L * 1024 * 1024;
    private static final long MAX_PIXELS = 100_000_000L;
    private static final long MAX_DECODE_PIXELS = 24_000_000L;
    private static final int MAX_STORED_DIMENSION = 2048;
    private static final float JPEG_QUALITY = 0.88f;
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
        }
        if (entityManager == null) {
            return;
        }

        Properties dbOwners = new Properties();
        scanLegacyOwners(dbOwners);
        boolean changed = false;
        for (String name : dbOwners.stringPropertyNames()) {
            String owner = dbOwners.getProperty(name);
            String existing = legacyOwners.getProperty(name);
            if (existing == null || !existing.equals(owner)) {
                legacyOwners.setProperty(name, owner);
                changed = true;
            }
        }

        if (changed || !isStoredFile(index)) {
            Path temporary = Files.createTempFile(rootLocation, ".legacy-file-owners-", ".tmp");
            try {
                try (var output = Files.newOutputStream(temporary)) {
                    legacyOwners.store(output, "Legacy file ownership");
                }
                try {
                    Files.move(temporary, index, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                } catch (AtomicMoveNotSupportedException ignored) {
                    Files.move(temporary, index, StandardCopyOption.REPLACE_EXISTING);
                }
            } finally {
                Files.deleteIfExists(temporary);
            }
        }
    }

    private void scanLegacyOwners(Properties target) {
        for (String entity : new String[]{"Recipe", "CTMUser", "FoodIntakeUnit"}) {
            for (Object[] row : entityManager.createQuery(
                    "select asset.imageUrl, asset.household.id from " + entity
                            + " asset where asset.imageUrl is not null and asset.household is not null", Object[].class)
                    .getResultList()) {
                recordLegacyOwner(target, (String) row[0], "household-" + row[1]);
            }
        }
        for (String entity : new String[]{"BlindBox", "BlindBoxItem"}) {
            for (String url : entityManager.createQuery(
                    "select asset.imageUrl from " + entity + " asset where asset.imageUrl is not null", String.class)
                    .getResultList()) {
                recordLegacyOwner(target, url, CATALOG);
            }
        }
        for (String url : entityManager.createQuery(
                "select asset.bannerUrl from BlindBoxCollection asset where asset.bannerUrl is not null",
                String.class).getResultList()) {
            recordLegacyOwner(target, url, CATALOG);
        }
    }

    private void recordLegacyOwner(Properties target, String url, String owner) {
        String filename = extractLegacyFilename(url);
        if (filename != null && isStoredFile(rootLocation.resolve(filename))) {
            target.merge(filename, owner, (existing, incoming) ->
                    existing.equals(incoming) ? existing : "conflict");
        }
    }

    static String extractLegacyFilename(String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        String trimmed = url.trim();
        int hash = trimmed.indexOf('#');
        if (hash >= 0) trimmed = trimmed.substring(0, hash);
        int query = trimmed.indexOf('?');
        if (query >= 0) trimmed = trimmed.substring(0, query);

        int files = trimmed.lastIndexOf("/files/");
        if (files < 0) {
            return null;
        }
        String raw = trimmed.substring(files + "/files/".length());
        if (raw.startsWith("catalog/")) {
            raw = raw.substring("catalog/".length());
        }
        String decoded;
        try {
            decoded = URLDecoder.decode(raw.replace("+", "%2B"), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException ignored) {
            decoded = raw;
        }
        return validFilename(decoded) ? decoded : null;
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
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Image must be between 1 byte and 25 MiB.");
        }
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new StorageException("Could not read uploaded image.", e);
        }
        try {
            return storeImage(bytes, scope);
        } catch (IllegalArgumentException e) {
            log.warn("Rejected image upload (scope={}, contentType={}, size={}, header={}): {}",
                    scope, file.getContentType(), bytes.length, headerHex(bytes), e.getMessage());
            String reason = e.getMessage() != null && !e.getMessage().isBlank()
                    ? e.getMessage()
                    : "Invalid or unsupported image.";
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or unsupported image: " + reason, e);
        } catch (IOException e) {
            throw new StorageException("Could not write image.", e);
        }
    }

    private static String headerHex(byte[] data) {
        if (data == null || data.length == 0) {
            return "";
        }
        int len = Math.min(12, data.length);
        StringBuilder sb = new StringBuilder(len * 3);
        for (int i = 0; i < len; i++) {
            if (i > 0) sb.append(' ');
            sb.append(String.format("%02X", data[i]));
        }
        return sb.toString();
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

        boolean preserveAlpha = image.getColorModel().hasAlpha();
        image = resizeIfNeeded(image, MAX_STORED_DIMENSION, preserveAlpha);

        String extension = preserveAlpha ? ".png" : ".jpg";
        byte[] encodedBytes = preserveAlpha ? encodePng(image) : encodeJpeg(image, JPEG_QUALITY);
        if (preserveAlpha && encodedBytes.length > MAX_STORED_BYTES) {
            BufferedImage flattened = flattenToRgb(image);
            encodedBytes = encodeJpeg(flattened, JPEG_QUALITY);
            extension = ".jpg";
        }
        if (encodedBytes.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("Encoded image exceeds the storage limit.");
        }
        String filename = UUID.randomUUID() + extension;
        Files.write(directory(rootLocation.resolve(scope)).resolve(filename), encodedBytes,
                StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        return filename;
    }

    private static BufferedImage resizeIfNeeded(BufferedImage src, int maxDim, boolean preserveAlpha) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= maxDim && h <= maxDim && (preserveAlpha || src.getType() == BufferedImage.TYPE_INT_RGB)) {
            return src;
        }
        double scale = Math.min(1.0, (double) maxDim / Math.max(w, h));
        int targetW = Math.max(1, (int) Math.round(w * scale));
        int targetH = Math.max(1, (int) Math.round(h * scale));
        int targetType = preserveAlpha ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB;
        BufferedImage out = new BufferedImage(targetW, targetH, targetType);
        Graphics2D g2d = out.createGraphics();
        g2d.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g2d.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        if (preserveAlpha) {
            g2d.drawImage(src, 0, 0, targetW, targetH, null);
        } else {
            g2d.drawImage(src, 0, 0, targetW, targetH, Color.WHITE, null);
        }
        g2d.dispose();
        return out;
    }

    private static BufferedImage flattenToRgb(BufferedImage src) {
        BufferedImage rgb = new BufferedImage(src.getWidth(), src.getHeight(), BufferedImage.TYPE_INT_RGB);
        Graphics2D g2d = rgb.createGraphics();
        g2d.drawImage(src, 0, 0, Color.WHITE, null);
        g2d.dispose();
        return rgb;
    }

    private static byte[] encodePng(BufferedImage image) throws IOException {
        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
        ImageIO.write(image, "png", encoded);
        return encoded.toByteArray();
    }

    private static byte[] encodeJpeg(BufferedImage image, float quality) throws IOException {
        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
        Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpg");
        if (writers.hasNext()) {
            ImageWriter writer = writers.next();
            try {
                ImageWriteParam param = writer.getDefaultWriteParam();
                param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                param.setCompressionQuality(quality);
                try (ImageOutputStream ios = ImageIO.createImageOutputStream(encoded)) {
                    writer.setOutput(ios);
                    writer.write(null, new IIOImage(image, null, null), param);
                }
            } finally {
                writer.dispose();
            }
        } else {
            ImageIO.write(image, "jpg", encoded);
        }
        return encoded.toByteArray();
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
                int w = reader.getWidth(0);
                int h = reader.getHeight(0);
                long pixels = (long) w * h;
                if (pixels > MAX_PIXELS) {
                    throw new IllegalArgumentException("Image dimensions exceed the limit.");
                }
                ImageReadParam readParam = reader.getDefaultReadParam();
                if (pixels > MAX_DECODE_PIXELS) {
                    int subsample = (int) Math.ceil(Math.sqrt((double) pixels / MAX_DECODE_PIXELS));
                    readParam.setSourceSubsampling(subsample, subsample, 0, 0);
                }
                return reader.read(0, readParam);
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
            if (!isStoredFile(file)) {
                throw missing();
            }
            if (legacyOwner == null && entityManager != null) {
                Properties resolved = new Properties();
                scanLegacyOwners(resolved);
                String discovered = resolved.getProperty(filename);
                if (discovered != null) {
                    legacyOwners.setProperty(filename, discovered);
                    legacyOwner = discovered;
                    if (catalog || CATALOG.equals(legacyOwner)) {
                        scope = CATALOG;
                    }
                }
            }
            if (!scope.equals(legacyOwner)) {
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
