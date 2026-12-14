package com.couple.taskmanager.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OllamaClientServiceTest {

    private OllamaClientService service;

    @BeforeEach
    void setup() {
        service = spy(new OllamaClientService());
        ReflectionTestUtils.setField(service, "ollamaApiUrl", "http://192.168.2.99:11434/api/chat");
        ReflectionTestUtils.setField(service, "fallbackOllamaApiUrl", "http://ollama:11434/api/chat");
        ReflectionTestUtils.setField(service, "textModel", "qwen3.5:4b");
        ReflectionTestUtils.setField(service, "visionModel", "qwen3.5:4b");
        ReflectionTestUtils.setField(service, "fallbackTextModel", "qwen3.5:4b");
        ReflectionTestUtils.setField(service, "fallbackVisionModel", "qwen3.5:4b");
    }

    @Test
    void chatJson_usesPrimaryWhenAvailableAndSkipsFallback() {
        doReturn("{\"storeName\":\"Costco\"}")
                .when(service)
                .executeChatJson(eq("http://192.168.2.99:11434/api/chat"), eq("qwen3.5:4b"), anyString(), isNull(), anyDouble(), any());

        String out = service.chatJson("parse this", null, 0.1);

        assertEquals("{\"storeName\":\"Costco\"}", out);
        verify(service, never()).executeChatJson(eq("http://ollama:11434/api/chat"), anyString(), anyString(), any(), anyDouble(), any());
    }

    @Test
    void chatJson_fallsBackToSecondaryWhenPrimaryFails() {
        doThrow(new OllamaClientService.OllamaException("OLLAMA_UNREACHABLE", "PC asleep"))
                .when(service)
                .executeChatJson(eq("http://192.168.2.99:11434/api/chat"), eq("qwen3.5:4b"), anyString(), eq("imgBase64"), anyDouble(), any());
        doReturn("{\"storeName\":\"IGA\"}")
                .when(service)
                .executeChatJson(eq("http://ollama:11434/api/chat"), eq("qwen3.5:4b"), anyString(), eq("imgBase64"), anyDouble(), any());

        String out = service.chatJson("parse receipt", "imgBase64", 0.1);

        assertEquals("{\"storeName\":\"IGA\"}", out);
        verify(service, times(1)).executeChatJson(eq("http://ollama:11434/api/chat"), eq("qwen3.5:4b"), anyString(), eq("imgBase64"), anyDouble(), any());
    }
}
