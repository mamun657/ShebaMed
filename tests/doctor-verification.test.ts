import { describe, it, expect } from "vitest";
import {
  bmdcStatus,
  isVerifiedDoctor,
  normalizeBmdcNumber,
} from "../lib/doctor-verification";

describe("normalizeBmdcNumber", () => {
  it("trims, uppercases and normalizes separators", () => {
    expect(normalizeBmdcNumber("  a-1234 ")).toBe("A-1234");
    expect(normalizeBmdcNumber("bm dc / 42")).toBe("BM DC/42");
    expect(normalizeBmdcNumber("a  -  b   /c")).toBe("A-B/C");
    expect(normalizeBmdcNumber("x99")).toBe("X99");
  });
});

describe("bmdcStatus", () => {
  const verifiedProfile = {
    registrationNumber: "A-1234",
    bmdcVerification: {
      status: "VERIFIED",
      registrationNumber: "A-1234",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "checked register",
      reason: null,
      decidedAt: new Date(),
      decidedBy: "admin1",
      automated: false,
    },
  };
  it("is UNVERIFIED when the field is missing", () => {
    expect(bmdcStatus(null)).toBe("UNVERIFIED");
    expect(bmdcStatus({ registrationNumber: "A-1234" })).toBe("UNVERIFIED");
  });
  it("is UNVERIFIED when the snapshot no longer matches the number", () => {
    expect(
      bmdcStatus({ ...verifiedProfile, registrationNumber: "B-9999" }),
    ).toBe("UNVERIFIED");
    // Lazy backfill: normalized form stored, snapshot still matches
    expect(
      bmdcStatus({
        ...verifiedProfile,
        registrationNumber: "a -1234",
      }),
    ).toBe("VERIFIED");
  });
  it("maps REJECTED and VERIFIED states", () => {
    expect(
      bmdcStatus({
        ...verifiedProfile,
        bmdcVerification: {
          ...verifiedProfile.bmdcVerification,
          status: "REJECTED",
        },
      }),
    ).toBe("REJECTED");
    expect(bmdcStatus(verifiedProfile)).toBe("VERIFIED");
  });
});

describe("isVerifiedDoctor", () => {
  const verifiedProfile = {
    registrationNumber: "A-1234",
    bmdcVerification: { status: "VERIFIED", registrationNumber: "A-1234" },
  };
  const doctor = (professionalStatus: string, status = "ACTIVE") => ({
    role: "DOCTOR",
    status,
    professionalStatus,
  });
  it("requires approved account and verified registration", () => {
    expect(isVerifiedDoctor(doctor("APPROVED"), verifiedProfile)).toBe(true);
    expect(isVerifiedDoctor(doctor("PENDING"), verifiedProfile)).toBe(false);
    expect(isVerifiedDoctor(doctor("APPROVED"), {})).toBe(false);
    expect(
      isVerifiedDoctor(doctor("APPROVED"), {
        ...verifiedProfile,
        bmdcVerification: {
          status: "REJECTED",
          registrationNumber: "A-1234",
        },
      }),
    ).toBe(false);
    expect(
      isVerifiedDoctor(doctor("APPROVED", "SUSPENDED"), verifiedProfile),
    ).toBe(false);
    expect(isVerifiedDoctor({ ...doctor("APPROVED"), role: "PATIENT" }, verifiedProfile)).toBe(false);
  });
});
