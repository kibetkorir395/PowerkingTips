// pages/Payments/PaystackPaymentsV1.jsx
import { useCallback, useEffect, useRef, useState } from "react";
import Swal from "sweetalert2";
import { useAuth } from "../../context/AuthContext";
import { usePrice } from "../../context/PriceContext";
import { useCurrency } from "../../context/CurrencyContext.jsx";
import {
  getSubscriptionPeriod,
  formatPhoneNumber,
  isValidPhoneNumber,
} from "./paymentUtils";
import "./Payments.scss";
import "sweetalert2/dist/sweetalert2.min.css";

// API Configuration
const API_BASE_URL = "https://genuine-flow-production-b0ae.up.railway.app";

const SUBSCRIPTION_PLANS = [
  { id: "daily", value: 250, label: "Daily VIP", period: "Daily" },
  { id: "weekly", value: 800, label: "7 Days VIP", period: "Weekly" },
  { id: "monthly", value: 2500, label: "30 Days VIP", period: "Monthly" },
  { id: "yearly", value: 8000, label: "1 Year VIP", period: "Yearly" },
];

const POLL_INTERVAL_MS = 5000;
const POLL_MAX_ATTEMPTS = 30;

export default function PaystackPaymentsV1({ setTransactionData }) {
  const { price, setPrice } = usePrice();
  const { currentUser } = useAuth();
  const {
    selectedCountry,
    setSelectedCountry,
    showCountrySelector,
    setShowCountrySelector,
    userCountry,
    getSymbol,
    getCurrencyCode,
    getCountries,
    isLoadingRate,
  } = useCurrency();

  const [processing, setProcessing] = useState(false);
  const [convertedPrice, setConvertedPrice] = useState(price);

  const pollRef = useRef(null);
  const isDoneRef = useRef(false);

  // Keep converted price in sync with context
  useEffect(() => {
    setConvertedPrice(price);
  }, [price]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      Swal.close();
    };
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    isDoneRef.current = true;
  }, []);

  /**
   * Single source of truth for what gets sent to the parent.
   * Called exactly once per successful payment.
   */
  const finalizePayment = useCallback(
    (reference, amount) => {
      const period = getSubscriptionPeriod(price);
      const payload = {
        type: "credit",
        amount,
        period: period.toLowerCase(),
        description: `${period} VIP Subscription`,
        category: "Subscription",
        plan: period,
        currency: getCurrencyCode(),
        paymentMethod: "Paystack",
        reference,
      };

      /*if (import.meta.env.DEV) {
        console.log("[Paystack] Finalizing transaction:", payload);
      }*/

      setTransactionData(payload);
    },
    [price, getCurrencyCode, setTransactionData]
  );

  const startPaymentPolling = useCallback(
    (reference) => {
      if (pollRef.current) clearInterval(pollRef.current);
      isDoneRef.current = false;

      let attempts = 0;
      const amountToPay = Math.round(convertedPrice);

      const checkStatus = async () => {
        if (isDoneRef.current) return;

        if (attempts >= POLL_MAX_ATTEMPTS) {
          stopPolling();
          Swal.fire({
            title: "Payment Timeout",
            html: "⏰ Payment monitoring timeout. Please check your transaction history.",
            icon: "warning",
            confirmButtonText: "OK",
          });
          setProcessing(false);
          return;
        }
        attempts++;

        try {
          const res = await fetch(`${API_BASE_URL}/api/status/${reference}`);
          const data = await res.json();

          if (!data.success) return;

          if (data.paid) {
            stopPolling();

            await Swal.fire({
              title: "Payment Successful! 🎉",
              html: `
                <div style="text-align: center;">
                  <i class="fas fa-check-circle" style="font-size: 48px; color: #10b981;"></i>
                  <h3 style="margin: 15px 0;">${getSymbol()} ${amountToPay} Paid</h3>
                  <p>Your VIP subscription payment was successful!</p>
                  <p style="font-size: 0.85rem; color: #666; margin-top: 10px;">
                    Reference: ${reference}
                  </p>
                </div>
              `,
              icon: "success",
              confirmButtonText: "Activate Subscription",
            });

            finalizePayment(reference, amountToPay);
            setProcessing(false);
            return;
          }

          if (data.can_retry) {
            stopPolling();
            Swal.fire({
              title: "Payment Not Completed",
              html: "⚠️ Payment not completed. You can try again.",
              icon: "warning",
              confirmButtonText: "OK",
            });
            setProcessing(false);
          }
        } catch (err) {
          // Transient network error — keep polling until maxAttempts
          if (import.meta.env.DEV) {
            console.warn(`[Paystack] Poll attempt ${attempts} failed`, err);
          }
        }
      };

      pollRef.current = setInterval(checkStatus, POLL_INTERVAL_MS);
    },
    [convertedPrice, finalizePayment, getSymbol, stopPolling]
  );

  const submitOTP = useCallback(async (reference, otp) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/submit-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp: otp.trim(), reference }),
      });
      const data = await res.json();
      if (data.success) return true;

      Swal.showValidationMessage(
        data.message || "Invalid OTP. Please try again."
      );
      return false;
    } catch {
      Swal.showValidationMessage("OTP verification failed. Please try again.");
      return false;
    }
  }, []);

  const initiatePayment = useCallback(
    async (phone) => {
      if (!currentUser?.email) {
        Swal.fire({
          title: "Login Required",
          text: "User email not found. Please login again.",
          icon: "warning",
        });
        return;
      }

      setProcessing(true);
      Swal.fire({
        title: "Initiating Payment",
        html: "Connecting to M-Pesa...",
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      try {
        const amountToPay = Math.round(convertedPrice);
        const payload = {
          email: currentUser.email,
          amount: amountToPay,
          phone: formatPhoneNumber(phone),
          userId: currentUser.email,
          activation_type: "vip_subscription",
          currency: getCurrencyCode(),
          country: selectedCountry,
        };

        const res = await fetch(`${API_BASE_URL}/api/initialize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();

        if (!data.success) {
          throw new Error(data.message || "Payment initialization failed");
        }

        Swal.close();

        // Handle each authorization flow
        if (data.status === "success") {
          await Swal.fire({
            title: "Payment Successful! 🎉",
            html: `
              <div style="text-align: center;">
                <i class="fas fa-check-circle" style="font-size: 48px; color: #10b981;"></i>
                <h3 style="margin: 15px 0;">${getSymbol()} ${amountToPay} Paid</h3>
                <p>Your VIP subscription payment was successful!</p>
              </div>
            `,
            icon: "success",
            confirmButtonText: "Activate Subscription",
          });
          finalizePayment(data.reference, amountToPay);
          setProcessing(false);
          return;
        }

        if (data.requires_otp) {
          const result = await Swal.fire({
            title: "OTP Required",
            html: "📱 OTP sent! Please check your phone for the authorization code.",
            input: "text",
            inputPlaceholder: "Enter OTP",
            showCancelButton: true,
            confirmButtonText: "Submit OTP",
            cancelButtonText: "Cancel",
            showLoaderOnConfirm: true,
            preConfirm: async (otp) => {
              if (!otp) {
                Swal.showValidationMessage("Please enter the OTP");
                return false;
              }
              return submitOTP(data.reference, otp);
            },
          });

          if (result.isConfirmed && result.value) {
            startPaymentPolling(data.reference);
          } else {
            setProcessing(false);
          }
          return;
        }

        if (data.requires_authorization) {
          await Swal.fire({
            title: "Check Your Phone",
            html: `
              <div style="text-align: center;">
                <i class="fas fa-mobile-alt" style="font-size: 48px; color: #065f46;"></i>
                <h3 style="margin: 15px 0;">Enter M-Pesa PIN</h3>
                <p>Check your phone to authorize payment of <strong>${getSymbol()} ${amountToPay}</strong></p>
                <p><small>Phone: ${payload.phone}</small></p>
              </div>
            `,
            icon: "info",
            confirmButtonText: "OK",
          });
          startPaymentPolling(data.reference);
          return;
        }

        // Generic "initiated" state
        await Swal.fire({
          title: "Payment Initiated",
          html: `📱 ${data.message || "Payment processing..."}`,
          icon: "info",
          confirmButtonText: "OK",
        });
        startPaymentPolling(data.reference);
      } catch (err) {
        Swal.close();
        Swal.fire({
          title: "Payment Failed",
          html: `
            <p>${err.message || "Unable to process payment. Please try again."}</p>
            <p style="font-size: 0.8rem; color: #666; margin-top: 10px;">
              Ensure your phone number is correct and you have sufficient M-Pesa balance.
            </p>
          `,
          icon: "error",
          confirmButtonText: "Try Again",
        });
        setProcessing(false);
      }
    },
    [
      currentUser,
      convertedPrice,
      selectedCountry,
      getCurrencyCode,
      getSymbol,
      startPaymentPolling,
      submitOTP,
      finalizePayment,
    ]
  );

  const handlePayment = useCallback(async () => {
    if (!currentUser) {
      Swal.fire({
        title: "Login Required",
        text: "Please login first to continue with payment",
        icon: "warning",
        confirmButtonText: "OK",
      });
      return;
    }

    const { value: phone } = await Swal.fire({
      title: "Enter M-Pesa Phone Number",
      html: `
        <div style="text-align: center; margin-bottom: 15px;">
          <i class="fas fa-mobile-alt" style="font-size: 48px; color: #065f46;"></i>
        </div>
        <p>Accepted formats: 07XXXXXXXX, 01XXXXXXXX, 2547XXXXXXXX, +2547XXXXXXXX, 7XXXXXXXX</p>
      `,
      input: "tel",
      inputPlaceholder: "e.g., 0712345678",
      showCancelButton: true,
      confirmButtonText: "Continue",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#059669",
      inputValidator: (value) => {
        if (!value) return "Phone number is required!";
        if (!isValidPhoneNumber(value)) {
          return "Please enter a valid Kenyan phone number";
        }
        return null;
      },
    });

    if (!phone) return;
    await initiatePayment(phone);
  }, [currentUser, initiatePayment]);

  const handlePlanSelect = useCallback(
    (planValue) => {
      setPrice(planValue);
    },
    [setPrice]
  );

  const countries = getCountries();
  const currentPeriodLabel = getSubscriptionPeriod(price).toUpperCase();
  const displayPrice = isLoadingRate ? "Loading..." : `${getSymbol()} ${convertedPrice}`;

  return (
    <div className="kora-payment-wrapper">
      {/* Country Selector */}
      <div className="country-selector">
        <div
          className="selected-country"
          onClick={() => setShowCountrySelector(!showCountrySelector)}
        >
          <span className="flag">{countries[selectedCountry]?.flag || "🌍"}</span>
          <span className="country-name">{selectedCountry}</span>
          <span className="dropdown-arrow">
            {showCountrySelector ? "▲" : "▼"}
          </span>
        </div>

        {showCountrySelector && (
          <div className="country-dropdown">
            {Object.entries(countries).map(([country, config]) => (
              <div
                key={country}
                className={`country-option ${
                  selectedCountry === country ? "active" : ""
                }`}
                onClick={() => {
                  setSelectedCountry(country);
                  setShowCountrySelector(false);
                }}
              >
                <span className="flag">{config.flag}</span>
                <span className="country-name">{country}</span>
                <span className="currency">{config.currency}</span>
              </div>
            ))}
          </div>
        )}

        {userCountry && userCountry !== selectedCountry && (
          <div className="detected-country">
            🔍 Detected: {userCountry}
            <button onClick={() => setSelectedCountry(userCountry)}>
              Use detected
            </button>
          </div>
        )}
      </div>

      {/* Plan Selector */}
      <div className="plan-selector">
        {SUBSCRIPTION_PLANS.map((plan) => (
          <label
            key={plan.id}
            className={`plan-option ${price === plan.value ? "active" : ""}`}
          >
            <input
              type="radio"
              name="subscription-plan"
              value={plan.value}
              checked={price === plan.value}
              onChange={() => handlePlanSelect(plan.value)}
            />
            <span className="plan-label">{plan.label}</span>
            <span className="plan-price">
              {isLoadingRate ? "Loading..." : `${getSymbol()} ${plan.value}`}
            </span>
          </label>
        ))}
      </div>

      {/* Payment Section */}
      <div className="kora-payment">
        <h3>
          GET {currentPeriodLabel} VIP FOR {displayPrice}
        </h3>

        <button
          onClick={handlePayment}
          className="confirm-payment-btn btn"
          disabled={processing || isLoadingRate}
        >
          {processing ? (
            <span>
              <i className="fas fa-spinner fa-spin"></i> PROCESSING...
            </span>
          ) : isLoadingRate ? (
            <span>
              <i className="fas fa-spinner fa-spin"></i> LOADING RATES...
            </span>
          ) : (
            <span>
              <i className="fas fa-mobile-alt"></i> Pay Now
            </span>
          )}
        </button>
      </div>
    </div>
  );
}