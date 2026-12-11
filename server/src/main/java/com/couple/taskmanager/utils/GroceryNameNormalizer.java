package com.couple.taskmanager.utils;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Normalizes grocery and ingredient names so minor spelling, casing,
 * accent, plural, and double-letter differences collapse cleanly.
 */
public final class GroceryNameNormalizer {

    private static final Pattern TRAILING_RECIPE_QTY = Pattern.compile("(?i)\\s+x\\d+(?:[.,]\\d+)?$");
    private static final Pattern MULTI_SPACE = Pattern.compile("\\s+");
    private static final Pattern DIACRITICS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");
    private static final Pattern REPEATED_LETTERS = Pattern.compile("(.)\\1+");

    private GroceryNameNormalizer() {
    }

    public static String cleanDisplayName(String raw) {
        if (raw == null) return "";
        String cleaned = raw
                .replace('\u00A0', ' ')
                .replace('’', '\'')
                .replace('‘', '\'')
                .trim();
        cleaned = TRAILING_RECIPE_QTY.matcher(cleaned).replaceAll("").trim();
        cleaned = MULTI_SPACE.matcher(cleaned).replaceAll(" ");
        if (cleaned.isEmpty()) return "";
        return Character.toUpperCase(cleaned.charAt(0)) + cleaned.substring(1);
    }

    public static String toNormalizedKey(String raw) {
        String cleaned = cleanDisplayName(raw);
        if (cleaned.isEmpty()) return "";
        String replaced = cleaned
                .replace("œ", "oe").replace("Œ", "oe")
                .replace("æ", "ae").replace("Æ", "ae");
        String decomposed = Normalizer.normalize(replaced, Normalizer.Form.NFD);
        String stripped = DIACRITICS.matcher(decomposed).replaceAll("");
        String lower = stripped.toLowerCase(Locale.ROOT);
        lower = lower.replaceAll("[^a-z0-9'\\-\\s]", " ");
        return MULTI_SPACE.matcher(lower).replaceAll(" ").trim();
    }

    public static String toSkeletonKey(String rawOrNormalized) {
        String norm = toNormalizedKey(rawOrNormalized);
        if (norm.isEmpty()) return "";
        String[] tokens = norm.split(" ");
        StringBuilder sb = new StringBuilder();
        for (String token : tokens) {
            if (token.isEmpty()) continue;
            String t = token;
            if (t.length() >= 4) {
                boolean endsWithProtected = t.endsWith("us") || t.endsWith("is")
                        || t.endsWith("as") || t.endsWith("os") || t.endsWith("ss");
                if (!endsWithProtected && t.endsWith("s")) {
                    t = t.substring(0, t.length() - 1);
                } else if ((t.endsWith("eaux") || t.endsWith("aux")) && t.length() >= 5) {
                    t = t.substring(0, t.length() - 1);
                }
                t = REPEATED_LETTERS.matcher(t).replaceAll("$1");
            }
            if (sb.length() > 0) sb.append(' ');
            sb.append(t);
        }
        return sb.toString();
    }

    public static boolean areCloseMatch(String skeletonA, String skeletonB) {
        if (skeletonA == null || skeletonB == null || skeletonA.isEmpty() || skeletonB.isEmpty()) {
            return false;
        }
        if (skeletonA.equals(skeletonB)) return true;
        if (skeletonA.length() >= 6 && skeletonB.length() >= 6
                && skeletonA.charAt(0) == skeletonB.charAt(0)
                && Math.abs(skeletonA.length() - skeletonB.length()) <= 1) {
            return levenshtein(skeletonA, skeletonB) <= 1;
        }
        return false;
    }

    public static boolean hasAccents(String s) {
        if (s == null) return false;
        return !Normalizer.isNormalized(s, Normalizer.Form.NFD);
    }

    private static int levenshtein(String a, String b) {
        int[] prev = new int[b.length() + 1];
        int[] curr = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) prev[j] = j;
        for (int i = 1; i <= a.length(); i++) {
            curr[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                curr[j] = Math.min(Math.min(curr[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            int[] tmp = prev;
            prev = curr;
            curr = tmp;
        }
        return prev[b.length()];
    }
}
