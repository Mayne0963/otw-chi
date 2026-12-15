"use client";

import { useState, useMemo } from "react";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementsOptions } from "@stripe/stripe-js";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

interface PaymentFormProps {
  clientSecret: string;
  amount: number;
  returnPath?: string;
  onSuccess: (paymentIntentId: string) => void;
  onError?: (error: string) => void;
}

function PaymentForm({
  clientSecret: _clientSecret,
  amount,
  returnPath,
  onSuccess,
  onError,
}: PaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!stripe || !elements) {
      return;
    }

    setProcessing(true);

    try {
      const resolvedReturnUrl = returnPath
        ? (returnPath.startsWith('http')
            ? returnPath
            : `${window.location.origin}${returnPath.startsWith('/') ? returnPath : `/${returnPath}`}`)
        : `${window.location.origin}/order?payment=success`;

      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: resolvedReturnUrl,
        },
        redirect: "if_required",
      });

      if (error) {
        toast({
          title: "Payment failed",
          description: error.message || "Unable to process payment",
          variant: "destructive",
        });
        onError?.(error.message || "Payment failed");
      } else if (paymentIntent && paymentIntent.status === "succeeded") {
        toast({
          title: "Payment successful",
          description: "Your payment has been processed",
        });
        onSuccess(paymentIntent.id);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Payment processing failed";
      toast({
        title: "Payment error",
        description: errorMessage,
        variant: "destructive",
      });
      onError?.(errorMessage);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PaymentElement />
      <Button
        type="submit"
        disabled={!stripe || processing}
        className="w-full"
      >
        {processing ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Processing...
          </>
        ) : (
          `Pay $${(amount / 100).toFixed(2)}`
        )}
      </Button>
    </form>
  );
}

interface StripePaymentFormProps {
  amountCents: number;
  initialClientSecret: string;
  returnPath?: string;
  onSuccess: (paymentIntentId: string) => void;
  onError?: (error: string) => void;
}

export default function StripePaymentForm({
  amountCents,
  initialClientSecret: clientSecret,
  returnPath,
  onSuccess,
  onError,
}: StripePaymentFormProps) {
  const stripePublishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  const stripeConfigured = Boolean(stripePublishableKey);
  const stripePromise = useMemo(() => {
    if (!stripePublishableKey) return null;
    return loadStripe(stripePublishableKey);
  }, [stripePublishableKey]);

  if (!stripeConfigured) {
    return (
      <div className="rounded-lg border border-red-500/50 bg-red-500/10 p-4 text-center">
        <p className="text-red-600 dark:text-red-400">
          Stripe is not configured (missing publishable key).
        </p>
        <p className="mt-1 text-xs text-red-500/80">Set <code>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</code> in env.</p>
      </div>
    );
  }

  if (!clientSecret) {
    return (
      <div className="rounded-lg border border-red-500/50 bg-red-500/10 p-4 text-center">
        <p className="text-red-600 dark:text-red-400">
          Unable to load payment form. Please try again.
        </p>
      </div>
    );
  }

  const options: StripeElementsOptions = {
    clientSecret,
    appearance: {
      theme: "stripe",
      variables: {
        colorPrimary: "#0F172A",
        colorBackground: "#ffffff",
        colorText: "#1e293b",
        colorDanger: "#ef4444",
        fontFamily: "system-ui, sans-serif",
        spacingUnit: "4px",
        borderRadius: "8px",
      },
    },
  };

  return (
    <Elements key={clientSecret} stripe={stripePromise} options={options}>
      <PaymentForm
        clientSecret={clientSecret}
        amount={amountCents}
        returnPath={returnPath}
        onSuccess={onSuccess}
        onError={onError}
      />
    </Elements>
  );
}
