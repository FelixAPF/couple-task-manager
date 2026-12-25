package com.couple.taskmanager.model;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.enums.Room;
import com.fasterxml.jackson.annotation.JsonBackReference;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.persistence.*;
import lombok.*;
import java.util.Date;

@Entity
@Getter
@Setter
@AllArgsConstructor
@NoArgsConstructor
public class Task {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @NonNull
    private String title;

    @NonNull
    private String description;

    @NonNull
    private Frequency frequency;

    @NonNull
    private Room room;

    // Only the household activity endpoint can replace the pause rule.
    @Embedded
    @com.fasterxml.jackson.annotation.JsonIgnore
    private TaskActivity activity;

    // NEW FIELDS FOR ROLLING LOGIC
    private Date startDate;
    private Date dueDate;

    @Column(columnDefinition="BOOLEAN DEFAULT false")
    @JsonProperty("isFixedDay")
    @NonNull
    private boolean isFixedDay;

    private Date referenceDate;

    @Column(columnDefinition="BOOLEAN DEFAULT false")
    @NonNull
    private boolean isNotified;

    @Column(columnDefinition="BOOLEAN DEFAULT false")
    @NonNull
    private boolean doNotify;

    @ManyToOne
    @JoinColumn(name = "assignee_id")
    @JsonBackReference("user-assigned-tasks")
    private CTMUser assignee; // Null means unassigned (household pool)

    @ManyToOne
    @JoinColumn(name = "claimed_by_id")
    @JsonBackReference("user-claimed-tasks")
    private CTMUser claimedBy; // Null means unclaimed

    @ManyToOne
    @JsonBackReference("household-tasks")
    private Household household;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "procedure_id")
    private Procedure procedure;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "reward_key_id")
    private com.couple.taskmanager.model.blindbox.BlindBoxKey rewardKey;

    @Column(name = "reward_key_quantity")
    private Integer rewardKeyQuantity = 1;


    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (o == null || getClass() != o.getClass()) return false;
        Task task = (Task) o;
        return id != null && id.equals(task.id);
    }

    @Override
    public int hashCode() {
        return id != null ? id.hashCode() : 31;
    }
}