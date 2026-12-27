package kr.it.reserve.mailbox.bulk;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.util.List;

public record BulkMailRequest(
        @NotNull @Size(min = 2, max = 500)
        List<@NotBlank @Email @Size(max = 255) @Pattern(regexp = "[^\\s,;<>]+") String> recipients,
        @NotBlank @Size(max = 500) @Pattern(regexp = "[^\\r\\n]+") String subject,
        @NotBlank @Size(max = 5000) String body, Boolean marketing) {
    public boolean requiresConsent() {
        return !Boolean.FALSE.equals(marketing);
    }
}
