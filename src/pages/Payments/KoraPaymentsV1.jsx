// components/Payments/KoraPaymentsV1.js
import { useContext, useState, useEffect} from "react";
import { useAuth } from "../../context/AuthContext";
import { usePrice } from "../../context/PriceContext";
import { useCurrency } from "../../context/CurrencyContext";
import {
  SUBSCRIPTION_PLANS,
  getSubscriptionPeriod,
} from "./paymentUtils";
import Swal from "sweetalert2";
import "./Payments.scss";

export default function KoraPaymentsV1({setTransactionData}) {
  const { price, setPrice } = usePrice();
  const { currentUser } = useAuth();
  const [poll, setPoll] = useState(0);
 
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
  const [convertedPrices, setConvertedPrices] = useState({
    daily: 250,
    weekly: 800,
    monthly: 2500,
    yearly: 8000,
  });

  const priceOptions = {
    Daily: 250,
    Weekly: 800,
    Monthly: 2500,
    Yearly: 8000,
  };

  // Subscription plans
  const subscriptionPlans = [
    { id: "daily", value: 250, label: "Daily VIP", period: "Daily" },
    { id: "weekly", value: 800, label: "7 Days VIP", period: "Weekly" },
    { id: "monthly", value: 2500, label: "30 Days VIP", period: "Monthly" },
    { id: "yearly", value: 8000, label: "1 Year VIP", period: "Yearly" },
  ];

  // Update converted prices when country changes
  useEffect(() => {
    const countries = getCountries();
    const rate = countries[selectedCountry]?.rate || 1;
    
    setConvertedPrices({
      daily: Math.round(priceOptions.Daily * rate),
      weekly: Math.round(priceOptions.Weekly * rate),
      monthly: Math.round(priceOptions.Monthly * rate),
      yearly: Math.round(priceOptions.Yearly * rate),
    });
  }, [selectedCountry]);

  const getCurrentConvertedPrice = () => {
    const period = getSubscriptionPeriod(price).toLowerCase();
    return convertedPrices[period] || price;
  };

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const reference = urlParams.get("reference");

    if (reference && !processing) {
      verifyTransaction(reference);
    }
  }, []);

  const verifyTransaction = async (reference) => {
    setProcessing(true);

    Swal.fire({
      title: "Verifying Payment",
      text: "Please wait...",
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => Swal.showLoading(),
    });

    try {
      //Swal.close();
      const response = await fetch(
        `https://api.korapay.com/merchant/api/v1/charges/${reference}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_KORA_SK_KEY}`,
            "Content-Type": "application/json",
          }
        }
      );

      const result = await response.json();

      if (result && result.data) {
        console.log(result)
        if(result.data.status === 'success' && result.data.amount === result.data.amount_paid) {
          await setTransactionData({
            type: 'credit',
            amount: getCurrentConvertedPrice(),
            period: getSubscriptionPeriod(price).toLowerCase(),
            description: `${getSubscriptionPeriod(price)} VIP Subscription`,
            category: 'Subscription',
            plan: getSubscriptionPeriod(price),
            currency: getCurrencyCode(),
            paymentMethod: "Kora",
            reference,
            ...(result.data.mobile_money?.mobile_number && { number: result.data.mobile_money.mobile_number })         
          });
        } else if (result.data.status === 'processing') {
          
            /*if(poll < 3) {
              Swal.fire({
                title: "Payment Verification Pending",
                text: "Have You Completed the Payment? Click 'Verify Again' if yes",
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#00ae58',
                cancelButtonColor: '#d33',
                confirmButtonText: 'Verify Again',
                cancelButtonText: 'Cancel',
                preConfirm: async (login) => {
                  verifyTransaction(reference)
                  poll += 1 
                },
                allowOutsideClick: () => !Swal.isLoading()
              })
            } else {
              window.history.replaceState({}, document.title, window.location.pathname);
            }*/

            const { isConfirmed, isDismissed, dismiss } = await Swal.fire({
              title: "Payment Verification Pending",
              text: "Have You Completed the Payment? Click 'Verify Again' if yes",
              icon: "question",
              showCancelButton: true,
              confirmButtonColor: "#00ae58",
              cancelButtonColor: "#d33",
              confirmButtonText: "Verify Again",
              cancelButtonText: "Cancel",
              allowOutsideClick: () => !Swal.isLoading(),
            });
            
            if (isConfirmed) {
              // User clicked "Verify Again" → retry
              return verifyTransaction(reference);
            }
            
            if (isDismissed) {
              // User clicked "Cancel", pressed ESC, or clicked backdrop
              window.history.replaceState({}, document.title, window.location.pathname);
            }

          
        } else {
          window.history.replaceState({}, document.title, window.location.pathname);
            Swal.close();
            Swal.fire({
              title: "Verification Failed",
              text: "Please contact support",
              icon: "error",
              confirmButtonText: "OK",
            });
        }
      } else {
        throw new Error(result.message);
        setProcessing(false)
        Swal.close();
      }
 
      //‘type’ represents the transaction event type and could be one of the following: ‘success’, ‘failed’, ‘pending’, ‘close’.
    } catch (error) {
      Swal.close();
      Swal.fire({
        title: "Verification Error",
        text: "Please contact support",
        icon: "error",
        confirmButtonText: "OK",
      });
    } finally {
      setProcessing(false);
    }
  };

  const handlePayment = async () => {
    if (!currentUser) {
      Swal.fire({
        title: "Login Required",
        text: "Please login first",
        icon: "warning",
        confirmButtonText: "OK",
      });
      return;
    }

    setProcessing(true);

    Swal.fire({
      title: "Initializing Payment",
      text: "Please wait...",
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => Swal.showLoading(),
    });

    try {
      const countries = getCountries();
      const countryConfig = countries[selectedCountry];
      const amountToPay = Math.round(getCurrentConvertedPrice());
      const reference = `ref-${Date.now()}-${Math.random()
        .toString(36)
        .substr(2, 9)}`;
      const currentUrl = window.location.href.split("?")[0];

      const paymentData = {
        amount: amountToPay,
        redirect_url: `${currentUrl}`,
        currency: countryConfig.currency,
        reference: reference,
        narration: `${getSubscriptionPeriod(price)} VIP Subscription`,
        customer: {
          name: currentUser.email/*?.split("@")[0]*/ || "Customer",
          email: currentUser.email,
        },
        metadata: {
          plan: getSubscriptionPeriod(price),
          user_id: currentUser.email,
        },
      };

      const response = await fetch(
        "https://api.korapay.com/merchant/api/v1/charges/initialize",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_KORA_SK_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(paymentData),
        }
      );

      const result = await response.json();
      Swal.close();

      if (result.status && result.data?.checkout_url) {
        window.location.href = result.data.checkout_url;
      } else {
        throw new Error(result.message || "Failed to initialize payment");
      }
    } catch (error) {
      setProcessing(false);
      Swal.fire({
        title: "Payment Error",
        text: error.message,
        icon: "error",
        confirmButtonText: "OK",
      });
    }
  };

  const handlePlanSelect = (planValue) => {
    setPrice(planValue);
  };

  const countries = getCountries();

  return (
    <div className="kora-payment-wrapper">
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

      <div className="plan-selector">
        {subscriptionPlans.map((plan) => {
          const convertedPrice = convertedPrices[plan.id] || plan.value;
          const currencySymbol = getSymbol();

          return (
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
                  : `${currencySymbol} ${Math.round(convertedPrice)}`}
              </span>
            </label>
          );
        })}
      </div>

      <div className="kora-payment">
        <h3>
          GET {getSubscriptionPeriod(price).toUpperCase()} VIP FOR{" "}
          {isLoadingRate
            ? "Loading..."
            : `${getSymbol()} ${Math.round(
                getCurrentConvertedPrice()
              )}`}
        </h3>

        <button
          onClick={handlePayment}
          className="confirm-payment-btn btn"
          disabled={processing || isLoadingRate}
        >
          {processing ? "PROCESSING..." : "Pay Now"}
        </button>
      </div>
    </div>
  );
}