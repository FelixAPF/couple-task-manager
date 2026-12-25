package com.couple.taskmanager.controller;

import com.couple.taskmanager.service.VersionService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class VersionControllerTest {
    @Test
    void exposesUncachedRevisionWithoutChangingAppVersion() throws Exception {
        VersionService service = mock(VersionService.class);
        when(service.get()).thenReturn("3.69");
        var mvc = MockMvcBuilders.standaloneSetup(new VersionController(service, "build-id")).build();
        mvc.perform(get("/version")).andExpect(status().isOk()).andExpect(content().string("3.69"));
        mvc.perform(get("/version/revision")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().string("build-id"));
    }
}
