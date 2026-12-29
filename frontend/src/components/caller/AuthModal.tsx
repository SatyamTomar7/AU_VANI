import { useState } from "react";
import { ArrowLeft, ArrowRight, ShieldCheck, X } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../../store";
import {
  clearOtpChallenge,
  setOtpModalOpen,
} from "../../store/callSlice";

interface AuthModalProps {
  initiateAuth: (mobile: string) => void;
  submitOtp: (otp: string) => void;
}

export function AuthModal({ initiateAuth, submitOtp }: AuthModalProps) {
  const dispatch = useAppDispatch();
  const { otpModalOpen, demoOtpHint, maskedMobile } = useAppSelector(
    (state) => state.call,
  );
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  if (!otpModalOpen) {
    return null;
  }
  const otpWasSent = maskedMobile !== null;

  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <section
        aria-labelledby="auth-title"
        aria-modal="true"
        className="glass-panel w-full max-w-md p-6 sm:p-8"
        role="dialog"
      >
        <div className="flex justify-between">
          <span className="icon-tile size-11">
            <ShieldCheck size={19} />
          </span>
          <button
            aria-label="Close verification"
            className="icon-button"
            onClick={() => {
              dispatch(setOtpModalOpen(false));
              dispatch(clearOtpChallenge());
            }}
            type="button"
          >
            <X size={18} />
          </button>
        </div>
        <h2 className="mt-6 text-xl font-semibold text-white" id="auth-title">
          Verify your identity
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          {otpWasSent
            ? `Enter the one-time code sent to ${maskedMobile}.`
            : "Enter your registered mobile number to receive a one-time code."}
        </p>
        {otpWasSent ? (
          <form
            className="mt-6 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              submitOtp(otp);
            }}
          >
            {demoOtpHint && (
              <p className="rounded-xl border border-amber-300/20 bg-amber-200/8 px-4 py-3 text-xs text-amber-100">
                Demo verification code: <strong>{demoOtpHint}</strong>
              </p>
            )}
            <label className="field-label" htmlFor="otp-entry">Verification code</label>
            <input
              autoComplete="one-time-code"
              className="text-field tracking-[0.35em]"
              id="otp-entry"
              inputMode="numeric"
              maxLength={6}
              onChange={(event) => setOtp(event.target.value.replace(/\D/gu, ""))}
              pattern="\d{6}"
              required
              value={otp}
            />
            <button className="primary-button w-full" type="submit">
              Verify code <ArrowRight size={16} />
            </button>
          </form>
        ) : (
          <form
            className="mt-6 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              initiateAuth(mobile);
            }}
          >
            <label className="field-label" htmlFor="mobile-entry">Mobile number</label>
            <input
              autoComplete="tel"
              className="text-field"
              id="mobile-entry"
              inputMode="tel"
              onChange={(event) => setMobile(event.target.value)}
              required
              value={mobile}
            />
            <button className="primary-button w-full" type="submit">
              Send verification code <ArrowRight size={16} />
            </button>
          </form>
        )}
        {otpWasSent && (
          <button
            className="mt-4 inline-flex items-center gap-2 text-xs text-slate-400 hover:text-white"
            onClick={() => {
              setOtp("");
              dispatch(clearOtpChallenge());
            }}
            type="button"
          >
            <ArrowLeft size={13} /> Use a different number
          </button>
        )}
      </section>
    </div>
  );
}
