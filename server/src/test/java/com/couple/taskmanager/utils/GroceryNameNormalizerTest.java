package com.couple.taskmanager.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class GroceryNameNormalizerTest {

    @Test
    void collapsesMozzarellaSpellingAndCaseVariants() {
        String s1 = GroceryNameNormalizer.toSkeletonKey("mozarela");
        String s2 = GroceryNameNormalizer.toSkeletonKey("mozzarella");
        String s3 = GroceryNameNormalizer.toSkeletonKey("Mozarella");

        assertEquals(s1, s2);
        assertEquals(s2, s3);
    }

    @Test
    void stripsLegacyRecipeQuantitySuffix() {
        assertEquals("Tomate", GroceryNameNormalizer.cleanDisplayName("tomate x2"));
        assertEquals("Tomate", GroceryNameNormalizer.cleanDisplayName("Tomate x1.5"));
    }

    @Test
    void normalizesAccentsLigaturesAndPlurals() {
        assertEquals(
                GroceryNameNormalizer.toSkeletonKey("Œufs"),
                GroceryNameNormalizer.toSkeletonKey("oeuf")
        );
        assertEquals(
                GroceryNameNormalizer.toSkeletonKey("Tomates"),
                GroceryNameNormalizer.toSkeletonKey("tomate")
        );
        assertEquals(
                GroceryNameNormalizer.toNormalizedKey("Huile d’olive"),
                GroceryNameNormalizer.toNormalizedKey("huile d'olive")
        );
    }

    @Test
    void preservesProtectedFinalSWords() {
        assertEquals("mais", GroceryNameNormalizer.toSkeletonKey("Maïs"));
        assertEquals("ananas", GroceryNameNormalizer.toSkeletonKey("Ananas"));
    }
}
