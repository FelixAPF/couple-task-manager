package com.couple.taskmanager.model;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import lombok.Data;
import java.util.*;

@Data
@Embeddable
public class GroceryPreferences {
    @Column(name="grocery_postal") private String postal;
    @Column(name="grocery_maxi") private String maxi;
    @Column(name="grocery_iga") private String iga;
    @Column(name="grocery_metro") private String metro;
    @Column(name="grocery_superc") private String superc;

    public Map<String,String> branches() {
        var result = new LinkedHashMap<String,String>();
        if (maxi != null && !maxi.isBlank()) result.put("maxi", maxi);
        if (iga != null && !iga.isBlank()) result.put("iga", iga);
        if (metro != null && !metro.isBlank()) result.put("metro", metro);
        if (superc != null && !superc.isBlank()) result.put("superc", superc);
        return result;
    }

    public void validate() {
        postal = postal == null ? "" : postal.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
        if (!postal.isEmpty() && !postal.matches("[GHJ]\\d[ABCEGHJ-NPRSTV-Z]\\d[ABCEGHJ-NPRSTV-Z]\\d"))
            throw new IllegalArgumentException("Code postal du Québec invalide");
        for (var entry : branches().entrySet())
            if (!entry.getValue().matches(entry.getKey().equals("iga") ? "\\d{4}" : "\\d{1,8}"))
                throw new IllegalArgumentException("Numéro de succursale invalide");
    }
}
