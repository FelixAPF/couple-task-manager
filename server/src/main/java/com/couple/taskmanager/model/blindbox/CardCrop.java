package com.couple.taskmanager.model.blindbox;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import lombok.Data;

@Embeddable
@Data
public class CardCrop {
    @Column(name = "crop_zoom")
    private Double zoom;
    @Column(name = "crop_offset_x")
    private Integer offsetX;
    @Column(name = "crop_offset_y")
    private Integer offsetY;
    @Column(name = "crop_fit")
    private Boolean fit;

    public boolean withinBounds() {
        return zoom != null && zoom >= 1 && zoom <= 3
                && offsetX != null && offsetX >= 0 && offsetX <= 100
                && offsetY != null && offsetY >= 0 && offsetY <= 100;
    }
}
