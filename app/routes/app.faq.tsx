import type { HeadersFunction } from "react-router";
import { useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { APP_NAME, configuredSupportEmail, supportSections } from "../content/public-policy";

export function loader() {
  return { supportEmail: configuredSupportEmail() };
}

export default function FaqPage() {
  const { supportEmail } = useLoaderData<typeof loader>();
  const sections = supportSections(supportEmail);

  return (
    <s-page heading={`${APP_NAME} FAQ`}>
      {sections.map((section) => (
        <s-section key={section.heading} heading={section.heading}>
          {section.paragraphs.map((paragraph) => (
            <s-paragraph key={paragraph}>{paragraph}</s-paragraph>
          ))}
        </s-section>
      ))}
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
