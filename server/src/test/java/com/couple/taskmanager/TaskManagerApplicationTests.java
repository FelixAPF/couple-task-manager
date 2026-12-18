package com.couple.taskmanager;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest
class TaskManagerApplicationTests {

    @Test
    void privateRoutesRequireLoginAndRegistrationIsRateLimited(
            @Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        mvc.perform(get("/files/sample.png")).andExpect(status().isUnauthorized());
        mvc.perform(get("/files/catalog/sample.png")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/auth/account")).andExpect(status().isUnauthorized());
        for (int i = 0; i < 5; i++) {
            mvc.perform(post("/auth/register").contentType("application/json").content("{}"))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(post("/auth/register").contentType("application/json").content("{}"))
                .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "60"));
    }

	@Test
	void contextLoads() {
	}
}