package com.couple.taskmanager.service;

import org.springframework.core.io.Resource;
import org.springframework.web.multipart.MultipartFile;

public interface IFileService {
    String store(MultipartFile file);
    String storeCatalogImage(MultipartFile file);
    String storeFromUrl(String urlString);
    String storeFromBytes(byte[] data, String extension);
    Resource loadImage(String filename, Integer width, boolean catalog);
}
