// Supabase Edge Function: Verify ₦1,500 Creator Verification Fee via Paystack/Flutterwave
// Deploy with: supabase functions deploy verify-payment
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { reference, provider = 'paystack', user_id } = await req.json();
    if (!reference || !user_id) {
      return new Response(JSON.stringify({ error: 'Missing reference or user_id' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const paystackKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    const flutterwaveKey = Deno.env.get('FLUTTERWAVE_SECRET_KEY');
    let paid = false;

    if (provider === 'paystack' && paystackKey) {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${paystackKey}` } }
      );
      const verifyData = await verifyRes.json();
      paid = verifyData?.data?.status === 'success' && verifyData?.data?.amount >= 150000;
    } else if (provider === 'flutterwave' && flutterwaveKey) {
      const verifyRes = await fetch(
        `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(reference)}/verify`,
        { headers: { Authorization: `Bearer ${flutterwaveKey}` } }
      );
      const verifyData = await verifyRes.json();
      paid = verifyData?.data?.status === 'successful' && verifyData?.data?.amount >= 1500;
    } else {
      return new Response(JSON.stringify({ error: 'Payment provider secret not configured' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!paid) {
      return new Response(JSON.stringify({ error: 'Payment verification failed or under ₦1,500' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { error } = await supabase
      .from('profiles')
      .update({
        is_verified: true,
        verification_status: 'verified',
        verification_paid_at: new Date().toISOString(),
      })
      .eq('id', user_id);

    if (error) throw error;

    return new Response(JSON.stringify({ success: true, verified: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
