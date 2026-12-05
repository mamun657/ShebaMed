"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowLeft,
  Eye,
  Pill,
  ShieldCheck,
  Stethoscope,
  Users,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Localize, LocaleSwitcher, useI18n } from "@/lib/i18n";
import type { GuestRole } from "@/demo/guest-workspace-fixtures";

const cards: { role: GuestRole; icon: typeof Users }[] = [
  { role: "patient", icon: Users },
  { role: "doctor", icon: Stethoscope },
  { role: "pharmacy", icon: Pill },
];

const cardCopy = {
  patient: {
    name: "Patient Dashboard",
    nameBn: "রোগীর ড্যাশবোর্ড",
    description: "Explore sample medical records, health overview and patient tools.",
    descriptionBn: "কাল্পনিক চিকিৎসা-নথি, স্বাস্থ্য সারসংক্ষেপ এবং রোগীর সুবিধা ঘুরে দেখুন।",
  },
  doctor: {
    name: "Doctor Dashboard",
    nameBn: "চিকিৎসকের ড্যাশবোর্ড",
    description: "Preview patient access, medical information and clinical workflows.",
    descriptionBn: "রোগীর তথ্য, চিকিৎসা-তথ্য এবং ক্লিনিক্যাল কাজের ধাপ দেখুন।",
  },
  pharmacy: {
    name: "Pharmacy Dashboard",
    nameBn: "ফার্মেসি ড্যাশবোর্ড",
    description: "Explore fictional pharmacies, medication availability and sample order workflows.",
    descriptionBn: "কাল্পনিক ফার্মেসি, ওষুধের প্রাপ্যতা এবং নমুনা অর্ডার দেখুন।",
  },
} as const;

export default function GuestRoleSelectionPage() {
  const { locale } = useI18n();
  const bangla = locale === "bn";

  return (
    <Localize>
      <main className="guest-selection-page">
        <header className="guest-selection-header">
          <div className="guest-selection-brand">
            <Brand />
            <Link href="/" aria-label={bangla ? "হোমপেজে ফিরুন" : "Back to homepage"}>
              <ArrowLeft size={18} />
              {bangla ? "হোমপেজ" : "Home"}
            </Link>
          </div>
          <div>
            <span className="guest-selection-safety">
              <ShieldCheck size={16} />
              {bangla ? "নিরাপদ · শুধু কৃত্রিম তথ্য" : "Safe · Synthetic Data Only"}
            </span>
            <LocaleSwitcher />
          </div>
        </header>
        <section className="guest-selection-content">
          <span className="section-kicker">
            {bangla ? "অ্যাকাউন্ট ছাড়াই প্ল্যাটফর্ম ঘুরে দেখুন" : "EXPLORE WITHOUT AN ACCOUNT"}
          </span>
          <h1>{bangla ? "অতিথি হিসেবে ShebaMed ঘুরে দেখুন" : "Explore ShebaMed as Guest"}</h1>
          <p>
            {bangla
              ? "যে ড্যাশবোর্ডটি দেখতে চান সেটি বেছে নিন। সব উদাহরণ কৃত্রিম এবং কেবল প্রিভিউয়ের জন্য।"
              : "Choose a dashboard to explore. All examples are fictional and for preview purposes only."}
          </p>
          <div className="guest-selection-note">
            <Eye size={18} />
            {bangla
              ? "অতিথি প্রিভিউ — শুধু কৃত্রিম তথ্য"
              : "Guest Preview — Synthetic Data Only"}
          </div>
          <div className="guest-role-cards">
            {cards.map(({ role, icon: Icon }) => {
              const copy = cardCopy[role];
              return (
                <article className={`guest-role-card guest-role-${role}`} key={role}>
                  <span className="guest-role-icon">
                    <Icon size={28} />
                  </span>
                  <span className="guest-card-preview-label">
                    {bangla ? "ড্যাশবোর্ড প্রিভিউ" : "Preview"}
                  </span>
                  <h2>{bangla ? copy.nameBn : copy.name}</h2>
                  <p>{bangla ? copy.descriptionBn : copy.description}</p>
                  <Button asChild>
                    <Link href={`/${role}/guest/dashboard`}>
                      {bangla ? "ড্যাশবোর্ড দেখুন" : "Explore Dashboard"}
                      <ArrowRight size={16} />
                    </Link>
                  </Button>
                </article>
              );
            })}
          </div>
          <div className="guest-selection-footer">
            <span>
              <ShieldCheck size={18} />
              {bangla
                ? "নিরাপদ প্রিভিউ · বাস্তব রোগীর তথ্য নেই · পাঠযোগ্য"
                : "Safe Preview · No Real Patient Data · Read-Only"}
            </span>
            <div className="guest-selection-account-actions">
              <Button asChild variant="outline" size="small">
                <Link href="/login">{bangla ? "সাইন ইন" : "Sign In"}</Link>
              </Button>
              <Button asChild size="small">
                <Link href="/register">{bangla ? "অ্যাকাউন্ট তৈরি করুন" : "Create Account"}</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>
    </Localize>
  );
}
