// Minimal SMS / email senders for OTP delivery. The full Notification module (§2.21)
// will replace this with templated, queued, multi-language delivery.
const axios = require('axios');
const nodemailer = require('nodemailer');
const env = require('../config/env');

let transporter = null;
const getTransporter = () => {
  if (!transporter && env.smtp.host) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
    });
  }
  return transporter;
};

const sendOtpSms = async (phone, otp) => {
  if (!env.msg91.authKey || !env.msg91.otpTemplateId) {
    console.log(`[sms:console] OTP for ${phone}: ${otp}`);
    return;
  }
  await axios.post(
    'https://control.msg91.com/api/v5/otp',
    { otp },
    {
      params: { template_id: env.msg91.otpTemplateId, mobile: phone.replace('+', '') },
      headers: { authkey: env.msg91.authKey, 'Content-Type': 'application/json' },
      timeout: 10000,
    }
  );
};

const sendOtpEmail = async (email, otp) => {
  const tx = getTransporter();
  if (!tx) {
    console.log(`[email:console] OTP for ${email}: ${otp}`);
    return;
  }
  await tx.sendMail({
    from: env.smtp.from,
    to: email,
    subject: `Your ArtCrew login code is ${otp}`,
    text: `Your ArtCrew verification code is ${otp}. It expires in ${env.otp.expiryMinutes} minutes. Do not share it with anyone.`,
  });
};

module.exports = { sendOtpSms, sendOtpEmail };
