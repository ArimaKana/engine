#include <common>
varying vec2 v_uv;
uniform sampler2D renderer_BlitTexture;

void main(){
	mediump vec4 color = texture2DSRGB(renderer_BlitTexture, v_uv);

    // This is final output, maybe has alpha
    // If we use premultiplied color to convert to sRGB. Since we ignored the background color, the greater the transparency, the greater the final composite color
    // But the actual transparent canvas can be composited with any color of the browser background

    // So we assume non-transparent SRGB conversion. Then use the Alpha value and the background canvas to do SRGB blending 
    // Although it is non-linear blending, it is more scientific
    if (color.a > EPSILON) {
        color.rgb = linearToSRGB(vec4(color.rgb / color.a, 1.0)).rgb * color.a;
    } else {
        color.rgb = linearToSRGB(vec4(color.rgb, 1.0)).rgb;
    }
    gl_FragColor = color;
}
