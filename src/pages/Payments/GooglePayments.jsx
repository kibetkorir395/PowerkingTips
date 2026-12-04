// components/Payments/GooglePayments.js
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { usePrice } from "../../context/PriceContext";
import { useCurrency } from "../../context/CurrencyContext.jsx";
import GooglePayButton from "@google-pay/button-react";
import { getSubscriptionPeriod } from "./paymentUtils";
import Swal from "sweetalert2";
import "./Payments.scss";
import "sweetalert2/dist/sweetalert2.min.css";

const SUBSCRIPTION_PLANS = [
  { id: "daily", value: 250, label: "Daily VIP", period: "Daily" },
  { id: "weekly", value: 800, label: "7 Days VIP", period: "Weekly" },
  { id: "monthly", value: 2500, label: "30 Days VIP", period: "Monthly" },
  { id: "yearly", value: 8000, label: "1 Year VIP", period: "Yearly" },
];

export default function GooglePayments({ setTransactionData }) {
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

  // Guard so we only finalize once per checkout
  const isDoneRef = useRef(false);

  // Reset the guard whenever the user changes plan
  useEffect(() => {
    isDoneRef.current = false;
  }, [price]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      Swal.close();
    };
  }, []);

  /**
   * Country → rate map (same source every other payment uses).
   */
  const countries = getCountries();
  const rate = countries[selectedCountry]?.rate || 1;

  /**
   * 🔑 Country conversion — this is the piece that was missing.
   * Converts the selected plan's base KES value into the selected
   * country's currency using the same `rate` the other components use.
   */
  const getCurrentConvertedPrice = useCallback(() => {
    return Math.round(price * rate);
  }, [price, rate]);

  /**
   * Same conversion for every plan (used by the plan selector cards).
   */
  const convertedPlans = useMemo(
    () =>
      SUBSCRIPTION_PLANS.map((plan) => ({
        ...plan,
        convertedValue: Math.round(plan.value * rate),
      })),
    [rate]
  );

  /**
   * Single source of truth for what gets sent to the parent.
   * Called exactly once per successful payment.
   */
  const finalizePayment = useCallback(
    (reference, amount) => {
      if (isDoneRef.current) return;
      isDoneRef.current = true;

      const period = getSubscriptionPeriod(price);
      const payload = {
        type: "credit",
        amount, // already converted
        period: period.toLowerCase(),
        description: `${period} VIP Subscription`,
        category: "Subscription",
        plan: period,
        currency: getCurrencyCode(),
        paymentMethod: "GPay",
        reference,
      };

      /*if (import.meta.env.DEV) {
        console.log("[GPay] Finalizing transaction:", payload);
      }*/

      setTransactionData(payload);
    },
    [price, getCurrencyCode, setTransactionData]
  );

  const getCountryCode = useCallback(() => {
    return countries[selectedCountry]?.code || "KE";
  }, [countries, selectedCountry]);

  /**
   * Called by @google-pay/button-react BEFORE the sheet opens.
   * Uses the converted amount so the user is charged in their
   * selected currency, not raw KES.
   */
  const getPaymentRequest = useCallback(() => {
    const amountToPay = getCurrentConvertedPrice();
    const currency = getCurrencyCode();
    const countryCode = getCountryCode();

    return {
      apiVersion: 2,
      apiVersionMinor: 0,
      allowedPaymentMethods: [
        {
          type: "CARD",
          parameters: {
            allowedAuthMethods: ["PAN_ONLY", "CRYPTOGRAM_3DS"],
            allowedCardNetworks: [
              "MASTERCARD",
              "VISA",
              "AMEX",
              "DISCOVER",
              "JCB",
            ],
          },
          tokenizationSpecification: {
            type: "PAYMENT_GATEWAY",
            parameters: {
              gateway: "paypal",
              gatewayMerchantId: "R7RTJ82X5S6KY",
            },
          },
        },
      ],
      merchantInfo: {
        merchantId: "BCR2DN5TU36KB6YI",
        merchantName: "Powerking Tips",
      },
      transactionInfo: {
        totalPriceStatus: "FINAL",
        totalPriceLabel: "Total",
        totalPrice: Number(amountToPay).toFixed(2),
        currencyCode: currency,
        countryCode: countryCode,
      },
      callbackIntents: ["PAYMENT_AUTHORIZATION"],
      emailRequired: true,
      shippingAddressRequired: false,
    };
  }, [getCurrentConvertedPrice, getCurrencyCode, getCountryCode]);

  /**
   * Called by Google after the user confirms in the sheet.
   * Returning SUCCESS dismisses the sheet; then onLoadPaymentData fires.
   */
  const onPaymentAuthorized = useCallback((paymentData) => {
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({ transactionState: "SUCCESS" });
      }, 500);
    });
  }, []);

  /**
   * Called after authorization with the full payment data.
   * This is where we finalize the transaction exactly once,
   * using the SAME converted amount that was charged.
   */
  const handleLoadPaymentData = useCallback(
    async (paymentData) => {
      if (isDoneRef.current) return;
      setProcessing(true);

      try {
        const amountToPay = getCurrentConvertedPrice();
        const reference =
          paymentData?.paymentMethodData?.tokenizationData?.token?.slice?.(
            0,
            24
          ) || `VIP-${getSubscriptionPeriod(price)}-${Date.now()}`;

        // If you need to send the Google Pay token to your backend,
        // do it here BEFORE calling finalizePayment:
        //
        // await fetch(`${API_BASE_URL}/api/googlepay/charge`, {
        //   method: "POST",
        //   headers: { "Content-Type": "application/json" },
        //   body: JSON.stringify({
        //     token: paymentData.paymentMethodData.tokenizationData.token,
        //     amount: amountToPay,
        //     currency: getCurrencyCode(),
        //     userId: currentUser?.email,
        //   }),
        // });

        finalizePayment(reference, amountToPay);
      } catch (error) {
        if (import.meta.env.DEV) {
          console.error("[GPay] finalize failed", error);
        }
        Swal.fire({
          title: "Error",
          text: "Payment was successful but upgrade failed. Please contact support.",
          icon: "error",
          confirmButtonText: "OK",
        });
        // Allow retry since we didn't actually finalize
        isDoneRef.current = false;
      } finally {
        setProcessing(false);
      }
    },
    [
      price,
      getCurrencyCode,
      currentUser,
      finalizePayment,
      getCurrentConvertedPrice,
    ]
  );

  const handleCancel = useCallback(() => {
    Swal.fire({
      title: "Payment Cancelled",
      text: "You cancelled the payment process.",
      icon: "info",
      confirmButtonText: "OK",
    });
  }, []);

  const handleError = useCallback((error) => {
    if (import.meta.env.DEV) {
      console.error("[GPay] error", error);
    }
    Swal.fire({
      title: "Payment Error",
      text:
        error?.statusMessage ||
        "Unable to process Google Pay payment. Please try again.",
      icon: "error",
      confirmButtonText: "OK",
    });
  }, []);

  const handlePlanSelect = useCallback(
    (planValue) => {
      setPrice(planValue);
    },
    [setPrice]
  );

  const currentPeriodLabel = getSubscriptionPeriod(price).toUpperCase();
  const displayPrice = isLoadingRate
    ? "Loading..."
    : `${getSymbol()} ${getCurrentConvertedPrice()}`;

  return (
    <div className="google-pay-wrapper">
      {/* Country Selection Section */}
      <div className="country-selector">
        <div
          className="selected-country"
          onClick={() => setShowCountrySelector(!showCountrySelector)}
        >
          <span className="flag">
            {countries[selectedCountry]?.flag || "🌍"}
          </span>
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

      {/* Subscription Plans Selector — now shows CONVERTED prices */}
      <div className="plan-selector">
        {convertedPlans.map((plan) => (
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
              {isLoadingRate
                ? "Loading..."
                : `${getSymbol()} ${plan.convertedValue}`}
            </span>
          </label>
        ))}
      </div>

      {/* Google Pay Button */}
      <div className="google-pay">
        <h3>
          GET {currentPeriodLabel} VIP FOR {displayPrice}
        </h3>

        {!processing && !isLoadingRate && (
          <GooglePayButton
            environment="PRODUCTION"
            buttonColor="black"
            buttonType="subscribe"
            buttonSizeMode="static"
            buttonRadius={8}
            buttonLocale="en"
            paymentRequest={getPaymentRequest()}
            onLoadPaymentData={handleLoadPaymentData}
            onPaymentAuthorized={onPaymentAuthorized}
            onCancel={handleCancel}
            onError={handleError}
            className="google-pay-btn"
          />
        )}

        {(processing || isLoadingRate) && (
          <div className="processing-indicator">
            <i className="fas fa-spinner fa-spin"></i>{" "}
            {isLoadingRate ? "LOADING RATES..." : "PROCESSING PAYMENT..."}
          </div>
        )}
      </div>
    </div>
  );
}