package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.StorageException;
import com.couple.taskmanager.exception.StorageFileNotFoundException;
import com.couple.taskmanager.model.StorageProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.stereotype.Service;
import org.springframework.util.FileSystemUtils;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.Iterator;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Stream;

@Service
public class FileServiceImpl implements IFileService {

    private final Path rootLocation;

    @Value("${app.base-url}")
    private String baseUrl;

    @Autowired
    public FileServiceImpl(StorageProperties properties) {
        if (properties.getLocation().trim().isEmpty()) {
            throw new StorageException("File upload location can not be Empty.");
        }
        this.rootLocation = Paths.get(properties.getLocation());
    }

    @Override
    public String store(MultipartFile file) {
        try {
            if (file.isEmpty() || Objects.requireNonNull(file.getOriginalFilename()).trim().isEmpty()) {
                throw new StorageException("Failed to store empty file.");
            }

            String originalFileName = file.getOriginalFilename();
            Path destinationFile = this.rootLocation.resolve(
                            Paths.get(originalFileName))
                    .normalize().toAbsolutePath();

            if (!destinationFile.getParent().equals(this.rootLocation.toAbsolutePath())) {
                throw new StorageException("Cannot store file outside current directory.");
            }

            try (InputStream inputStream = file.getInputStream()) {
                Files.copy(inputStream, destinationFile, StandardCopyOption.REPLACE_EXISTING);
            }

            return originalFileName;
        } catch (IOException e) {
            throw new StorageException("Failed to store file.", e);
        }
    }

    @Override
    public String storeFromUrl(String urlString) {
        try {
            URL url = new URL(urlString);
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.connect();

            if (connection.getResponseCode() != 200) {
                System.err.println("Failed to download image from URL, HTTP code: " + connection.getResponseCode());
                return null;
            }

            String fileName = UUID.randomUUID().toString() + ".jpg";
            Path destinationFile = this.rootLocation.resolve(Paths.get(fileName)).normalize().toAbsolutePath();

            try (InputStream in = connection.getInputStream()) {
                Files.copy(in, destinationFile, StandardCopyOption.REPLACE_EXISTING);
            }

            return fileName;
        } catch (Exception e) {
            System.err.println("Failed to download image from URL: " + e.getMessage());
            return null;
        }
    }

    @Override
    public String storeFromBytes(byte[] data, String extension) {
        try {
            if (data == null || data.length == 0) {
                System.err.println("Failed to store image: no data provided.");
                return null;
            }

            String safeExtension = (extension == null || extension.trim().isEmpty()) ? "jpg" : extension.trim();
            String fileName = UUID.randomUUID().toString() + "." + safeExtension;
            Path destinationFile = this.rootLocation.resolve(Paths.get(fileName)).normalize().toAbsolutePath();

            if (!destinationFile.getParent().equals(this.rootLocation.toAbsolutePath())) {
                throw new StorageException("Cannot store file outside current directory.");
            }

            Files.write(destinationFile, data,
                    java.nio.file.StandardOpenOption.CREATE,
                    java.nio.file.StandardOpenOption.TRUNCATE_EXISTING);

            return fileName;
        } catch (Exception e) {
            System.err.println("Failed to store image from bytes: " + e.getMessage());
            return null;
        }
    }

    @Override
    public Stream<Path> loadAll() {
        try {
            return Files.walk(this.rootLocation, 1)
                    .filter(path -> !path.equals(this.rootLocation))
                    .filter(Files::isRegularFile)
                    .map(this.rootLocation::relativize);
        } catch (IOException e) {
            throw new StorageException("Failed to read stored files", e);
        }
    }

    @Override
    public Path load(String filename) {
        return rootLocation.resolve(filename);
    }

    @Override
    public Resource loadAsResource(String filename) {
        try {
            Path file = load(filename);
            Resource resource = new UrlResource(file.toUri());
            if (resource.exists() || resource.isReadable()) {
                return resource;
            } else {
                throw new StorageFileNotFoundException("Could not read file: " + filename);
            }
        } catch (MalformedURLException e) {
            throw new StorageFileNotFoundException("Could not read file: " + filename, e);
        }
    }

    @Override
    public Resource loadAsThumbnailResource(String filename, int targetWidth) {
        try {
            Path rootAbs = this.rootLocation.toAbsolutePath().normalize();
            Path originalFile = rootAbs.resolve(filename).normalize();

            if (!originalFile.startsWith(rootAbs) || !Files.exists(originalFile)) {
                throw new StorageFileNotFoundException("Could not read file: " + filename);
            }

            // Snap requested width to safe bounds
            int safeWidth = Math.min(Math.max(targetWidth, 100), 1200);

            Path thumbDir = rootAbs.resolve("thumbs");
            Files.createDirectories(thumbDir);

            String baseName = filename.contains(".")
                    ? filename.substring(0, filename.lastIndexOf('.'))
                    : filename;
            Path thumbFile = thumbDir.resolve("w" + safeWidth + "_" + baseName + ".jpg");

            if (Files.exists(thumbFile) && Files.isReadable(thumbFile)) {
                return new UrlResource(thumbFile.toUri());
            }

            BufferedImage original = ImageIO.read(originalFile.toFile());
            if (original == null || original.getWidth() <= safeWidth) {
                return loadAsResource(filename);
            }

            int targetHeight = (int) Math.round((double) original.getHeight() * safeWidth / original.getWidth());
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

            return new UrlResource(thumbFile.toUri());
        } catch (StorageFileNotFoundException e) {
            throw e;
        } catch (Exception e) {
            // Fallback to full-size image if thumbnail generation fails
            return loadAsResource(filename);
        }
    }

    @Override
    public void deleteAll() {
        FileSystemUtils.deleteRecursively(rootLocation.toFile());
    }

    @Override
    public void init() {
        try {
            Files.createDirectories(rootLocation);
        } catch (IOException e) {
            throw new StorageException("Could not initialize storage", e);
        }
    }
}
