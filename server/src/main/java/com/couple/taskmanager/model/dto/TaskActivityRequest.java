package com.couple.taskmanager.model.dto;

import com.couple.taskmanager.model.TaskActivity;
import java.time.LocalDate;
import java.util.List;

public record TaskActivityRequest(List<Long> taskIds, TaskActivity.Mode activityMode,
                                  LocalDate pauseStart, LocalDate resumeOn) {}
