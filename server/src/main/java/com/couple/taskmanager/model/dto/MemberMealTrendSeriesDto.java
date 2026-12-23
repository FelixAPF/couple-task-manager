package com.couple.taskmanager.model.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MemberMealTrendSeriesDto {
    private Long memberId;
    private String name;
    private List<Long> counts;
    private List<Long> cumulativeCounts;
}
